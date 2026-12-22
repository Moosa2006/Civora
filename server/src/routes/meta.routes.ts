import { Router } from 'express';
import { getDepartments, getCategories, getSystemStats } from '../controllers/meta.controller.js';
import { publicCache } from '../middleware/publicCache.middleware.js';

const router = Router();

router.get('/departments', publicCache(300, 3600), getDepartments);
router.get('/categories', publicCache(300, 3600), getCategories);
router.get('/stats', publicCache(30, 60), getSystemStats);

export default router;
