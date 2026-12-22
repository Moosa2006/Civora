import { Router } from 'express';
import {
  getPublicMetrics,
  getPublicTrends,
  getStatusDistribution,
  getDepartmentAccountability,
  getPublicComplaints,
} from '../controllers/transparency.controller.js';
import { publicCache } from '../middleware/publicCache.middleware.js';

const router = Router();

// Public transparency analytics endpoints
router.get('/metrics', publicCache(30, 60), getPublicMetrics);
router.get('/trends', publicCache(30, 60), getPublicTrends);
router.get('/status-distribution', publicCache(30, 60), getStatusDistribution);
router.get('/departments', publicCache(30, 60), getDepartmentAccountability);
router.get('/complaints', getPublicComplaints);

export default router;
