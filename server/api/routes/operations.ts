/**
 * @file server/api/routes/operations.ts
 * Operations Command Center KPIs, QA Evaluations/Rubrics, Audit Logs & System Settings Routes
 */

import { Router, Request, Response } from 'express';
import { db } from '../../db/store.ts';
import { AuditLogger } from '../../core/audit.ts';
import { assertPermission, assertOwnerBillingAuthority } from '../../core/rbac.ts';
import { currentActor } from '../../core/identity.ts';
import { AIGateway } from '../../modules/ai/gateway.ts';

const ALLOWED_ORGANIZATION_SETTINGS_FIELDS = new Set<string>([
  'timezone',
  'defaultLanguage',
  'workingHours',
  'zeroCostMode',
  'aiMonthlyBudgetUsd',
  'aiExecutionMode',
]);

export function registerOperationsRoutes(apiRouter: Router): void {
  // ----------------------------------------------------
  // 7. Operations Command Center & Analytics KPIs
  // ----------------------------------------------------
  apiRouter.get('/operations/live', (_req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'conversation.read');
    const org = db.organizations.get(currentActor.organizationId);
    const convs = db.getConversations(currentActor.organizationId);
    const calls = db.getCalls(currentActor.organizationId);
    const tickets = db.getTickets(currentActor.organizationId);
    const agents = Array.from(db.agents.values()).filter((a) => a.organizationId === currentActor.organizationId);

    const activeConvs = convs.filter((c) => c.status === 'open').length;
    const waitingQueue = convs.filter((c) => c.status === 'queued' || !c.assignedAgentId).length;
    const activeCalls = calls.filter((c) => c.status === 'in_progress' || c.status === 'ringing').length;
    const completedCalls = calls.filter((c) => c.status === 'completed');
    const avgCallDuration =
      completedCalls.length > 0
        ? Math.round(completedCalls.reduce((sum, c) => sum + (c.durationSeconds || 0), 0) / completedCalls.length)
        : 185;

    const slaAtRisk = tickets.filter((t) => t.slaStatus === 'at_risk' || t.slaStatus === 'warning').length;
    const breachedCount = tickets.filter((t) => t.slaStatus === 'breached').length;
    const slaCompliancePercent =
      tickets.length > 0 ? Number((((tickets.length - breachedCount) / tickets.length) * 100).toFixed(1)) : 99.4;

    const agentsOnline = agents.filter((a) => a.status === 'online' || a.status === 'busy').length;
    const agentsBusy = agents.filter((a) => a.status === 'busy').length;

    res.json({
      success: true,
      data: {
        liveMetrics: {
          activeConversations: activeConvs,
          activeCalls: activeCalls,
          waitingQueue,
          slaAtRiskCount: slaAtRisk,
          slaCompliancePercent,
          averageHandlingTimeSeconds: avgCallDuration,
          agentsOnline,
          agentsBusy,
          serviceAvailabilityPercent: 99.9,
          aiComplianceAlerts: 0,
          openTicketsCount: tickets.filter((t) => t.status !== 'resolved' && t.status !== 'closed').length,
        },
        aiBudget: {
          monthlyLimitUsd: org?.settings?.aiMonthlyBudgetUsd ?? 250,
          currentSpendUsd: org?.settings?.aiCurrentMonthSpendUsd ?? 0,
          zeroCostMode: org?.settings?.zeroCostMode ?? true,
          aiExecutionMode: AIGateway.resolveExecutionMode(org?.settings),
        },
      },
    });
  });

  apiRouter.get('/operations/workload', (_req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'conversation.read');
    const agents = Array.from(db.agents.values()).filter((a) => a.organizationId === currentActor.organizationId);
    const convs = db.getConversations(currentActor.organizationId);
    const tickets = db.getTickets(currentActor.organizationId);

    const agentWorkloads = agents.map((agent) => {
      const user = db.users.get(agent.userId);
      const assignedConversations = convs.filter((c) => c.assignedAgentId === agent.id && c.status === 'open');
      const assignedTickets = tickets.filter((t) => t.assignedAgentId === agent.id && t.status !== 'resolved' && t.status !== 'closed');
      const utilization = agent.maxConcurrency > 0 ? Math.min(100, Math.round((assignedConversations.length / agent.maxConcurrency) * 100)) : 0;

      return {
        agentId: agent.id,
        agentName: user?.fullName || 'موظف خدمة',
        status: agent.status,
        activeChatsCount: assignedConversations.length,
        activeTicketsCount: assignedTickets.length,
        maxConcurrency: agent.maxConcurrency,
        utilizationPercent: utilization,
      };
    });

    res.json({
      success: true,
      data: {
        totalAgents: agents.length,
        onlineAgents: agents.filter((a) => a.status === 'online' || a.status === 'busy').length,
        workloads: agentWorkloads,
      },
    });
  });

  // ----------------------------------------------------
  // 8. QA & Coaching
  // ----------------------------------------------------
  apiRouter.get('/qa/evaluations', (_req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'qa.evaluate');
    const evals = Array.from(db.qaEvaluations.values()).filter((e) => e.organizationId === currentActor.organizationId);
    res.json({ success: true, data: evals });
  });

  apiRouter.get('/qa/rubrics', (_req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'conversation.read');
    const rubrics = Array.from(db.qaRubrics.values()).filter((r) => r.organizationId === currentActor.organizationId);
    res.json({ success: true, data: rubrics });
  });

  // ----------------------------------------------------
  // 9. Audit Logs
  // ----------------------------------------------------
  apiRouter.get('/audit/logs', (_req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'audit.read');
    const logs = AuditLogger.getEvents(currentActor.organizationId);
    res.json({ success: true, data: logs });
  });

  // ----------------------------------------------------
  // 10. System Settings & Zero-Cost Mode
  // ----------------------------------------------------
  apiRouter.get('/settings', (_req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'conversation.read');
    const org = db.organizations.get(currentActor.organizationId);
    res.json({
      success: true,
      data: org?.settings
        ? {
            ...org.settings,
            zeroCostMode: org.settings.zeroCostMode ?? true,
            aiExecutionMode: AIGateway.resolveExecutionMode(org.settings),
          }
        : {
            timezone: 'Asia/Riyadh',
            defaultLanguage: 'ar',
            workingHours: { start: '08:00', end: '20:00', days: [0, 1, 2, 3, 4] },
            zeroCostMode: true,
            aiExecutionMode: 'LOCAL_ONLY',
            aiMonthlyBudgetUsd: 250,
            aiCurrentMonthSpendUsd: 0,
          },
    });
  });

  apiRouter.post('/settings', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'settings.manage');

    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_SETTINGS_PAYLOAD', message: 'Settings payload must be a JSON object.' },
      });
      return;
    }

    const suppliedKeys = Object.keys(body);
    const disallowedKeys = suppliedKeys.filter((k) => !ALLOWED_ORGANIZATION_SETTINGS_FIELDS.has(k));
    if (disallowedKeys.length > 0) {
      res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_SETTINGS_FIELD',
          message: `Unrecognized or read-only settings field(s) rejected: ${disallowedKeys.join(', ')}`,
        },
      });
      return;
    }

    if (body.zeroCostMode !== undefined && typeof body.zeroCostMode !== 'boolean') {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_SETTINGS_VALUE', message: 'zeroCostMode must be a boolean.' },
      });
      return;
    }

    if (
      body.aiMonthlyBudgetUsd !== undefined &&
      (typeof body.aiMonthlyBudgetUsd !== 'number' || !Number.isFinite(body.aiMonthlyBudgetUsd) || body.aiMonthlyBudgetUsd < 0)
    ) {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_SETTINGS_VALUE', message: 'aiMonthlyBudgetUsd must be a non-negative finite number.' },
      });
      return;
    }

    if (
      body.aiExecutionMode !== undefined &&
      body.aiExecutionMode !== 'LOCAL_ONLY' &&
      body.aiExecutionMode !== 'CLOUD_FREE' &&
      body.aiExecutionMode !== 'CLOUD_PAID'
    ) {
      res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_SETTINGS_VALUE',
          message: 'aiExecutionMode must be one of LOCAL_ONLY, CLOUD_FREE, or CLOUD_PAID.',
        },
      });
      return;
    }

    // CDR-07 & Product Policy Section 3: Disabling zeroCostMode, activating CLOUD_PAID, or changing AI budget requires explicit Owner authority
    if (
      body.zeroCostMode === false ||
      body.aiExecutionMode === 'CLOUD_PAID' ||
      body.aiMonthlyBudgetUsd !== undefined
    ) {
      assertOwnerBillingAuthority(currentActor);
    }

    const org = db.organizations.get(currentActor.organizationId);
    if (org) {
      const nextSettings: Record<string, any> = { ...(org.settings || {}) };
      for (const key of suppliedKeys) {
        nextSettings[key] = body[key];
      }

      // Keep zeroCostMode and aiExecutionMode consistent
      if (body.aiExecutionMode === 'CLOUD_PAID') {
        nextSettings.zeroCostMode = false;
        nextSettings.aiExecutionMode = 'CLOUD_PAID';
      } else if (body.aiExecutionMode === 'CLOUD_FREE') {
        nextSettings.zeroCostMode = true;
        nextSettings.aiExecutionMode = 'CLOUD_FREE';
      } else if (body.aiExecutionMode === 'LOCAL_ONLY') {
        nextSettings.zeroCostMode = true;
        nextSettings.aiExecutionMode = 'LOCAL_ONLY';
      } else if (body.zeroCostMode === false) {
        nextSettings.zeroCostMode = false;
        nextSettings.aiExecutionMode = 'CLOUD_PAID';
      } else if (body.zeroCostMode === true && nextSettings.aiExecutionMode === 'CLOUD_PAID') {
        nextSettings.zeroCostMode = true;
        nextSettings.aiExecutionMode = 'LOCAL_ONLY';
      }

      org.settings = nextSettings as typeof org.settings;
      AuditLogger.log({
        organizationId: currentActor.organizationId,
        actorId: currentActor.userId,
        actorType: 'user',
        action: 'settings.update',
        entityType: 'organization',
        entityId: org.id,
        afterState: nextSettings,
      });
    }
    res.json({ success: true, data: org?.settings });
  });
}
