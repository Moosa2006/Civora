import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../lib/prisma.js';
import {
  trendsQuerySchema,
  publicComplaintsQuerySchema,
} from '../validation/transparency.validation.js';
import { ComplaintStatus, CivicWorkStatus } from '@prisma/client';

/**
 * GET /api/transparency/metrics
 * Comprehensive public transparency metrics derived from actual PostgreSQL records
 */
export async function getPublicMetrics(_req: Request, res: Response, next: NextFunction) {
  try {
    const [totalComplaints, complaintsGroupedByStatus, resolutionStats, civicWorksGroupedByStatus, progressStats] =
      await Promise.all([
        prisma.complaint.count(),
        prisma.complaint.groupBy({
          by: ['status'],
          _count: { status: true },
        }),
        prisma.$queryRaw<{ average: number | null; median: number | null }[]>`
          SELECT AVG(hours)::float8 AS average,
                 PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY hours)::float8 AS median
          FROM (
            SELECT EXTRACT(EPOCH FROM ("resolvedAt" - "createdAt")) / 3600 AS hours
            FROM "complaints"
            WHERE "resolvedAt" >= "createdAt"
          ) durations`,
        prisma.civicWork.groupBy({
          by: ['workStatus'],
          _count: { workStatus: true },
        }),
        prisma.executionProgressUpdate.aggregate({ _avg: { physicalProgressPercentage: true } }),
      ]);

    // Map status counts
    const statusCounts: Record<ComplaintStatus, number> = {
      SUBMITTED: 0,
      UNDER_REVIEW: 0,
      ASSIGNED: 0,
      IN_PROGRESS: 0,
      RESOLVED: 0,
      VERIFIED: 0,
      REOPENED: 0,
      REJECTED: 0,
      CLOSED: 0,
    };

    complaintsGroupedByStatus.forEach((item) => {
      statusCounts[item.status] = item._count.status;
    });

    const openCount =
      statusCounts.SUBMITTED +
      statusCounts.UNDER_REVIEW +
      statusCounts.ASSIGNED +
      statusCounts.IN_PROGRESS +
      statusCounts.REOPENED;

    const resolvedCount = statusCounts.RESOLVED + statusCounts.VERIFIED + statusCounts.CLOSED;
    const actionableTotal = totalComplaints - statusCounts.REJECTED;
    const resolutionRate =
      actionableTotal > 0 ? Number(((resolvedCount / actionableTotal) * 100).toFixed(1)) : 0;

    const toOneDecimal = (value: number | null | undefined) =>
      value === null || value === undefined ? null : Number(value.toFixed(1));

    const averageResolutionHours = toOneDecimal(resolutionStats[0]?.average);
    const medianResolutionHours = toOneDecimal(resolutionStats[0]?.median);

    // Civic projects metrics
    const projectStatusCounts: Record<CivicWorkStatus, number> = {
      PROPOSED: 0,
      SANCTIONED: 0,
      TENDERING: 0,
      IN_PROGRESS: 0,
      COMPLETED: 0,
      CANCELLED: 0,
    };

    let totalProjects = 0;
    civicWorksGroupedByStatus.forEach((item) => {
      projectStatusCounts[item.workStatus] = item._count.workStatus;
      totalProjects += item._count.workStatus;
    });

    const avgProgress = progressStats._avg.physicalProgressPercentage;
    const averageProjectProgress = toOneDecimal(avgProgress === null ? null : Number(avgProgress));

    return res.status(200).json({
      success: true,
      data: {
        complaints: {
          total: totalComplaints,
          open: openCount,
          assigned: statusCounts.ASSIGNED,
          inProgress: statusCounts.IN_PROGRESS,
          resolved: statusCounts.RESOLVED,
          verified: statusCounts.VERIFIED,
          reopened: statusCounts.REOPENED,
          rejected: statusCounts.REJECTED,
          closed: statusCounts.CLOSED,
          resolutionRate,
          averageResolutionHours,
          medianResolutionHours,
          statusBreakdown: statusCounts,
        },
        civicProjects: {
          total: totalProjects,
          active:
            projectStatusCounts.IN_PROGRESS +
            projectStatusCounts.SANCTIONED +
            projectStatusCounts.TENDERING,
          completed: projectStatusCounts.COMPLETED,
          statusBreakdown: projectStatusCounts,
          averagePhysicalProgress: averageProjectProgress,
        },
        generatedAt: new Date().toISOString(),
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/transparency/trends
 * Daily time series for complaint lodging vs resolution over a selected date range
 */
export async function getPublicTrends(req: Request, res: Response, next: NextFunction) {
  try {
    const parseResult = trendsQuerySchema.safeParse(req.query);
    if (!parseResult.success) {
      const issue = parseResult.error.issues?.[0];
      return res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: issue ? issue.message : 'Invalid query parameters.',
          details: parseResult.error.flatten().fieldErrors,
        },
      });
    }
    const query = parseResult.data;
    const days = query.days || 30;

    const startDate = new Date();
    startDate.setUTCDate(startDate.getUTCDate() - days);
    startDate.setUTCHours(0, 0, 0, 0);

    const complaints = await prisma.complaint.findMany({
      where: {
        OR: [{ createdAt: { gte: startDate } }, { resolvedAt: { gte: startDate } }],
      },
      select: {
        createdAt: true,
        resolvedAt: true,
      },
    });

    // Generate chronological buckets for each day
    const buckets: Record<string, { date: string; submitted: number; resolved: number }> = {};
    const curr = new Date(startDate);
    const now = new Date();

    while (curr <= now) {
      const dateKey = curr.toISOString().split('T')[0];
      buckets[dateKey] = { date: dateKey, submitted: 0, resolved: 0 };
      curr.setUTCDate(curr.getUTCDate() + 1);
    }

    complaints.forEach((c) => {
      const createdKey = c.createdAt.toISOString().split('T')[0];
      if (buckets[createdKey]) {
        buckets[createdKey].submitted += 1;
      }
      if (c.resolvedAt) {
        const resolvedKey = c.resolvedAt.toISOString().split('T')[0];
        if (buckets[resolvedKey]) {
          buckets[resolvedKey].resolved += 1;
        }
      }
    });

    const timeline = Object.values(buckets).sort((a, b) => a.date.localeCompare(b.date));

    return res.status(200).json({
      success: true,
      data: {
        periodDays: days,
        startDate: startDate.toISOString().split('T')[0],
        endDate: now.toISOString().split('T')[0],
        timeline,
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/transparency/status-distribution
 * Granular breakdown by status, category, and priority
 */
export async function getStatusDistribution(_req: Request, res: Response, next: NextFunction) {
  try {
    const [totalComplaints, byStatusGroup, byCategoryGroup, byPriorityGroup, categories] =
      await Promise.all([
        prisma.complaint.count(),
        prisma.complaint.groupBy({
          by: ['status'],
          _count: { status: true },
        }),
        prisma.complaint.groupBy({
          by: ['categoryId'],
          _count: { categoryId: true },
        }),
        prisma.complaint.groupBy({
          by: ['priority'],
          _count: { priority: true },
        }),
        prisma.complaintCategory.findMany({
          select: { id: true, code: true, name: true },
        }),
      ]);

    const categoryMap = new Map(categories.map((c) => [c.id, c]));

    const statusDistribution = byStatusGroup.map((item) => ({
      status: item.status,
      count: item._count.status,
      percentage:
        totalComplaints > 0
          ? Number(((item._count.status / totalComplaints) * 100).toFixed(1))
          : 0,
    }));

    const categoryDistribution = byCategoryGroup.map((item) => {
      const cat = categoryMap.get(item.categoryId);
      return {
        categoryId: item.categoryId,
        code: cat?.code || 'UNKNOWN',
        name: cat?.name || 'Uncategorized',
        count: item._count.categoryId,
        percentage:
          totalComplaints > 0
            ? Number(((item._count.categoryId / totalComplaints) * 100).toFixed(1))
            : 0,
      };
    });

    const priorityDistribution = byPriorityGroup.map((item) => ({
      priority: item.priority,
      count: item._count.priority,
      percentage:
        totalComplaints > 0
          ? Number(((item._count.priority / totalComplaints) * 100).toFixed(1))
          : 0,
    }));

    return res.status(200).json({
      success: true,
      data: {
        totalComplaints,
        byStatus: statusDistribution,
        byCategory: categoryDistribution,
        byPriority: priorityDistribution,
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/transparency/departments
 * Department-level accountability metrics with fair comparative indicators
 */
export async function getDepartmentAccountability(_req: Request, res: Response, next: NextFunction) {
  try {
    const [departments, totalComplaints, statusGroups, resolutionAverages] = await Promise.all([
      prisma.department.findMany({
        where: { isActive: true },
        select: { id: true, code: true, name: true, description: true },
        orderBy: { name: 'asc' },
      }),
      prisma.complaint.count(),
      prisma.complaint.groupBy({
        by: ['assignedDepartmentId', 'status'],
        where: { assignedDepartmentId: { not: null } },
        _count: { _all: true },
      }),
      prisma.$queryRaw<{ departmentId: string; hours: number }[]>`
        SELECT "assignedDepartmentId"::text AS "departmentId",
               (AVG(EXTRACT(EPOCH FROM ("resolvedAt" - "createdAt"))) / 3600)::float8 AS hours
        FROM "complaints"
        WHERE "assignedDepartmentId" IS NOT NULL AND "resolvedAt" >= "createdAt"
        GROUP BY "assignedDepartmentId"`,
    ]);

    const avgHoursByDepartment = new Map(resolutionAverages.map((r) => [r.departmentId, r.hours]));
    const countsByDepartment = new Map<string, Partial<Record<ComplaintStatus, number>>>();
    for (const group of statusGroups) {
      const departmentId = group.assignedDepartmentId!;
      const counts = countsByDepartment.get(departmentId) ?? {};
      counts[group.status] = group._count._all;
      countsByDepartment.set(departmentId, counts);
    }

    const departmentMetrics = departments.map((dept) => {
      const counts = countsByDepartment.get(dept.id) ?? {};
      const sum = (...statuses: ComplaintStatus[]) =>
        statuses.reduce((total, status) => total + (counts[status] ?? 0), 0);

      const totalAssigned = Object.values(counts).reduce((total, count) => total + count, 0);
      const activeCount = sum('ASSIGNED', 'IN_PROGRESS', 'UNDER_REVIEW', 'REOPENED');
      const resolvedCount = sum('RESOLVED', 'VERIFIED', 'CLOSED');
      const verifiedCount = sum('VERIFIED');
      const reopenedCount = sum('REOPENED');

      const resolutionRate =
        totalAssigned > 0 ? Number(((resolvedCount / totalAssigned) * 100).toFixed(1)) : 0;

      const avgHours = avgHoursByDepartment.get(dept.id);
      const avgResolutionHours = avgHours === undefined ? null : Number(avgHours.toFixed(1));

      const workloadShare =
        totalComplaints > 0 ? Number(((totalAssigned / totalComplaints) * 100).toFixed(1)) : 0;

      return {
        id: dept.id,
        code: dept.code,
        name: dept.name,
        description: dept.description,
        totalAssigned,
        activeCount,
        resolvedCount,
        verifiedCount,
        reopenedCount,
        resolutionRate,
        avgResolutionHours,
        workloadShare,
        contextNote: `${totalAssigned} grievances assigned (${workloadShare}% of city-wide grievances)`,
      };
    });

    return res.status(200).json({
      success: true,
      data: {
        departments: departmentMetrics,
        context: {
          totalCityComplaints: totalComplaints,
          fairComparisonGuidance:
            'Resolution rates and turnaround times should be interpreted in the context of total workload volume and jurisdictional complexity.',
        },
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/transparency/complaints
 * Public-safe searchable, filterable complaint explorer (Zero Citizen PII)
 */
export async function getPublicComplaints(req: Request, res: Response, next: NextFunction) {
  try {
    const parseResult = publicComplaintsQuerySchema.safeParse(req.query);
    if (!parseResult.success) {
      const issue = parseResult.error.issues?.[0];
      return res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: issue ? issue.message : 'Invalid query parameters.',
          details: parseResult.error.flatten().fieldErrors,
        },
      });
    }
    const query = parseResult.data;
    const { page, limit, status, categoryId, departmentId, search, startDate, endDate } = query;

    const skip = (page - 1) * limit;

    const whereClause: Record<string, unknown> = {};

    if (status) {
      whereClause.status = status;
    }
    if (categoryId) {
      whereClause.categoryId = categoryId;
    }
    if (departmentId) {
      whereClause.assignedDepartmentId = departmentId;
    }

    if (startDate || endDate) {
      whereClause.createdAt = {
        ...(startDate ? { gte: new Date(startDate) } : {}),
        ...(endDate ? { lte: new Date(endDate) } : {}),
      };
    }

    if (search && search.trim()) {
      const term = search.trim();
      whereClause.OR = [
        { trackingId: { contains: term, mode: 'insensitive' } },
        { title: { contains: term, mode: 'insensitive' } },
        { locality: { contains: term, mode: 'insensitive' } },
        { ward: { contains: term, mode: 'insensitive' } },
      ];
    }

    const [total, complaints] = await Promise.all([
      prisma.complaint.count({ where: whereClause }),
      prisma.complaint.findMany({
        where: whereClause,
        select: {
          id: true,
          trackingId: true,
          title: true,
          description: true,
          status: true,
          priority: true,
          locality: true,
          ward: true,
          isLocationPublic: true,
          primaryComplaint: {
            select: {
              id: true,
              trackingId: true,
              status: true,
              assignedDepartment: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                },
              },
            },
          },
          category: {
            select: {
              id: true,
              code: true,
              name: true,
            },
          },
          assignedDepartment: {
            select: {
              id: true,
              code: true,
              name: true,
            },
          },
          createdAt: true,
          resolvedAt: true,
          verifiedAt: true,
          updatedAt: true,
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
    ]);

    const totalPages = Math.ceil(total / limit) || 1;

    const formattedComplaints = complaints.map((c) => {
      const effectiveStatus = c.primaryComplaint ? c.primaryComplaint.status : c.status;
      const effectiveDepartment = c.assignedDepartment || c.primaryComplaint?.assignedDepartment || null;
      return {
        id: c.id,
        trackingId: c.trackingId,
        title: c.title,
        description: c.description,
        status: effectiveStatus,
        priority: c.priority,
        locality: c.locality,
        ward: c.ward,
        category: c.category,
        assignedDepartment: effectiveDepartment,
        isConsolidatedReport: Boolean(c.primaryComplaint),
        masterTrackingId: c.primaryComplaint?.trackingId || null,
        createdAt: c.createdAt,
        resolvedAt: c.resolvedAt,
        verifiedAt: c.verifiedAt,
        updatedAt: c.updatedAt,
      };
    });

    return res.status(200).json({
      success: true,
      data: {
        complaints: formattedComplaints,
        pagination: {
          page,
          limit,
          total,
          totalPages,
          hasNextPage: page < totalPages,
          hasPrevPage: page > 1,
        },
      },
    });
  } catch (err) {
    return next(err);
  }
}
