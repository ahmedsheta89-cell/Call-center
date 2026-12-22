/**
 * @file server/api/routes/recommendations.ts
 * Intelligent Recommendations, Next-Best-Action & QA Coaching Plans Routes
 */

import { Router, Request, Response } from 'express';
import { db, type RecommendationRecord, type CoachingPlanRecord } from '../../db/store.ts';
import { AuditLogger } from '../../core/audit.ts';
import { assertPermission } from '../../core/rbac.ts';
import { currentActor } from '../../core/identity.ts';
import { EventBus } from '../../core/events.ts';

export function registerRecommendationsRoutes(apiRouter: Router): void {
  apiRouter.get('/recommendations', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'conversation.read');
    const domain = req.query.domain as string;
    let list = db.getRecommendations(currentActor.organizationId);
    if (domain && domain !== 'all') {
      list = list.filter((r) => r.domain === domain);
    }
    res.json({ success: true, data: list });
  });

  apiRouter.post('/recommendations/:id/apply', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'settings.manage');
    const rec = db.getRecommendation(currentActor.organizationId, req.params.id);
    if (!rec) {
      res.status(404).json({ success: false, error: { message: 'Recommendation not found' } });
      return;
    }

    const updatedRec: RecommendationRecord = {
      ...rec,
      applied: true,
      appliedAt: new Date().toISOString(),
    };
    db.saveRecommendation(currentActor.organizationId, updatedRec);

    EventBus.publish('recommendation:applied', updatedRec);

    AuditLogger.log({
      organizationId: currentActor.organizationId,
      actorId: currentActor.userId,
      actorType: 'user',
      action: 'recommendation.apply',
      entityType: 'recommendation',
      entityId: updatedRec.id,
      afterState: { domain: updatedRec.domain, title: updatedRec.title, applied: true },
    });

    res.json({
      success: true,
      data: updatedRec,
      message: `تم تطبيق التوصية بنجاح: ${updatedRec.title}`,
    });
  });

  apiRouter.get('/qa/coaching-plans', (_req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'conversation.read');
    const plans = db.getCoachingPlans(currentActor.organizationId);
    res.json({ success: true, data: plans });
  });

  apiRouter.post('/qa/coaching-plans', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'qa.rubric.manage');
    const {
      id: requestedId,
      agentId,
      agentName,
      focusArea,
      recommendationText,
      title,
      targetMetric,
      dueDate,
      targetDate,
      recommendedActions,
    } = req.body || {};

    const resolvedText = recommendationText || title || 'خطة تدريبية وتطويرية مخصصة';
    const resolvedTitle = title || recommendationText || 'خطة تطوير الأداء والجودة';

    if (!agentName || !focusArea) {
      res.status(400).json({ success: false, error: { message: 'agentName and focusArea are required' } });
      return;
    }

    const id =
      typeof requestedId === 'string' && requestedId.trim() !== ''
        ? requestedId.trim()
        : `cp-dyn-${Date.now().toString(36)}`;
    const resolvedDueDate = dueDate || targetDate || new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
    const plan: CoachingPlanRecord = {
      id,
      organizationId: currentActor.organizationId,
      agentId: agentId || 'agt-general',
      agentName,
      title: resolvedTitle,
      focusArea,
      recommendationText: resolvedText,
      targetMetric: targetMetric || 'تحقيق هدف الجودة',
      status: 'active',
      assignedBy: currentActor.name || 'المشرف',
      dueDate: resolvedDueDate,
      targetDate: resolvedDueDate,
      progressPercent: 0,
      recommendedActions:
        recommendedActions && recommendedActions.length > 0
          ? recommendedActions
          : ['مراجعة سيناريوهات الدعم المعتمدة', 'جلسة تدريب مع مشرف الجودة'],
    };

    db.saveCoachingPlan(currentActor.organizationId, plan);

    AuditLogger.log({
      organizationId: currentActor.organizationId,
      actorId: currentActor.userId,
      actorType: 'user',
      action: 'qa.coaching_plan_create',
      entityType: 'coaching_plan',
      entityId: id,
      afterState: { agentName, focusArea, title: resolvedTitle },
    });

    res.json({ success: true, data: plan });
  });

  apiRouter.post('/qa/coaching-plans/:id/progress', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'coaching.plan.manage');
    const plan = db.getCoachingPlan(currentActor.organizationId, req.params.id);
    if (!plan) {
      res.status(404).json({ success: false, error: { message: 'Coaching plan not found' } });
      return;
    }
    const { progressPercent, status } = req.body || {};
    const updatedPlan: CoachingPlanRecord = { ...plan };
    if (typeof progressPercent === 'number') {
      updatedPlan.progressPercent = Math.min(100, Math.max(0, progressPercent));
      if (updatedPlan.progressPercent === 100) updatedPlan.status = 'completed';
      else if (updatedPlan.progressPercent > 0) updatedPlan.status = 'in_progress';
    }
    if (status) updatedPlan.status = status;

    db.saveCoachingPlan(currentActor.organizationId, updatedPlan);

    res.json({ success: true, data: updatedPlan });
  });
}
