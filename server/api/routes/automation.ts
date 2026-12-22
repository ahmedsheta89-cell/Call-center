/**
 * @file server/api/routes/automation.ts
 * Workflow Automation Rules, Simulation & EventBus-Driven Live Execution
 */

import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import { db } from '../../db/store.ts';
import { AuditLogger } from '../../core/audit.ts';
import { assertPermission } from '../../core/rbac.ts';
import { currentActor } from '../../core/identity.ts';
import { EventBus } from '../../core/events.ts';

function executeLiveAutomation(eventType: string, payload: any) {
  try {
    const orgId = payload?.organizationId;
    if (!orgId) return;
    const activeRules = Array.from(db.automationRules.values()).filter(
      (r) => r.organizationId === orgId && r.isActive
    );

    for (const rule of activeRules) {
      if (rule.trigger !== eventType && rule.trigger !== 'all_events') continue;
      let matches = true;
      const matchedConds: string[] = [];

      for (const cond of rule.conditions) {
        const [obj, key] = cond.field.split('.');
        const val = payload[obj] ? payload[obj][key] : payload[key || obj];
        if (cond.operator === 'equals' && String(val).toLowerCase() === String(cond.value).toLowerCase()) {
          matchedConds.push(`${cond.field} == ${cond.value}`);
        } else if (cond.operator === 'contains' && String(val).toLowerCase().includes(String(cond.value).toLowerCase())) {
          matchedConds.push(`${cond.field} contains ${cond.value}`);
        } else {
          matches = false;
          break;
        }
      }

      if (matches) {
        rule.executionCount += 1;
        rule.lastExecutedAt = new Date().toISOString();

        for (const action of rule.actions) {
          if (action.type === 'assign_team' && action.payload?.teamName && payload.id) {
            const ticket = db.tickets.get(payload.id);
            if (ticket) {
              const team = Array.from(db.teams.values()).find((t) => t.name.includes(String(action.payload.teamName)));
              if (team) {
                ticket.teamId = team.id;
                db.tickets.set(ticket.id, ticket);
              }
            }
          } else if (action.type === 'escalate_priority' && payload.id) {
            const ticket = db.tickets.get(payload.id);
            if (ticket) {
              ticket.priority = 'urgent';
              ticket.slaStatus = 'at_risk';
              db.tickets.set(ticket.id, ticket);
            }
          }
        }

        db.recordAutomationExecution({
          id: crypto.randomUUID(),
          organizationId: orgId,
          ruleId: rule.id,
          ruleName: rule.name,
          triggerEvent: eventType,
          matchedConditions: matchedConds,
          executedActions: rule.actions,
          status: 'success',
          executedAt: new Date().toISOString(),
        });
      }
    }
  } catch (err) {
    console.error('[Live Automation Execution Error]:', err);
  }
}

export function registerAutomationRoutes(apiRouter: Router): void {
  apiRouter.get('/automation/rules', (_req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'conversation.read');
    const rules = Array.from(db.automationRules.values()).filter(
      (r) => r.organizationId === currentActor.organizationId
    );
    res.json({ success: true, data: rules });
  });

  apiRouter.post('/automation/rules', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'settings.manage');
    const { name, trigger, conditions, actions } = req.body;
    if (!name || !trigger) {
      res.status(400).json({ success: false, error: { message: 'Name and trigger are required' } });
      return;
    }

    const ruleId = `rule-dyn-${Date.now().toString(36)}`;
    const newRule = {
      id: ruleId,
      organizationId: currentActor.organizationId,
      name,
      trigger,
      conditions: conditions || [],
      actions: actions || [],
      isActive: true,
      executionCount: 0,
      lastExecutedAt: undefined,
    };

    db.automationRules.set(ruleId, newRule);

    AuditLogger.log({
      organizationId: currentActor.organizationId,
      actorId: currentActor.userId,
      actorType: 'user',
      action: 'automation.rule_create',
      entityType: 'automation_rule',
      entityId: ruleId,
      afterState: { name, trigger },
    });

    res.json({ success: true, data: newRule });
  });

  apiRouter.put('/automation/rules/:id/toggle', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'settings.manage');
    const rule = db.automationRules.get(req.params.id);
    if (!rule || rule.organizationId !== currentActor.organizationId) {
      res.status(404).json({ success: false, error: { message: 'Rule not found' } });
      return;
    }

    rule.isActive = !rule.isActive;
    res.json({ success: true, data: rule });
  });

  apiRouter.delete('/automation/rules/:id', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'settings.manage');
    const rule = db.automationRules.get(req.params.id);
    if (!rule || rule.organizationId !== currentActor.organizationId) {
      res.status(404).json({ success: false, error: { message: 'Rule not found' } });
      return;
    }

    db.automationRules.delete(req.params.id);
    res.json({ success: true, message: 'Rule deleted successfully' });
  });

  apiRouter.post('/automation/simulate', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'ticket.escalate');
    const { eventType, payload } = req.body;
    const activeRules = Array.from(db.automationRules.values()).filter(
      (r) => r.organizationId === currentActor.organizationId && r.isActive
    );

    const matchedRules: Array<{
      ruleId: string;
      ruleName: string;
      matchedConditions: string[];
      executedActions: Array<{ type: string; payload: Record<string, unknown> }>;
    }> = [];

    for (const rule of activeRules) {
      let matches = true;
      const matchedConds: string[] = [];

      if (rule.trigger !== eventType && rule.trigger !== 'all_events') {
        continue;
      }

      for (const cond of rule.conditions) {
        const [obj, key] = cond.field.split('.');
        const val = payload[obj] ? payload[obj][key] : payload[key || obj];

        if (cond.operator === 'equals' && String(val).toLowerCase() === String(cond.value).toLowerCase()) {
          matchedConds.push(`${cond.field} == ${cond.value}`);
        } else if (cond.operator === 'contains' && String(val).toLowerCase().includes(String(cond.value).toLowerCase())) {
          matchedConds.push(`${cond.field} contains ${cond.value}`);
        } else {
          matches = false;
          break;
        }
      }

      if (matches) {
        rule.executionCount += 1;
        rule.lastExecutedAt = new Date().toISOString();
        matchedRules.push({
          ruleId: rule.id,
          ruleName: rule.name,
          matchedConditions: matchedConds,
          executedActions: rule.actions,
        });
      }
    }

    res.json({
      success: true,
      data: {
        eventType,
        rulesEvaluated: activeRules.length,
        rulesTriggeredCount: matchedRules.length,
        matchedRules,
        timestamp: new Date().toISOString(),
      },
    });
  });

  apiRouter.get('/automation/executions', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'conversation.read');
    const ruleId = req.query.ruleId as string;
    const list = db.getAutomationExecutions(currentActor.organizationId, ruleId);
    res.json({ success: true, data: list, count: list.length });
  });

  // Wire EventBus listeners for live event-driven automation
  EventBus.subscribe('ticket:created', (payload) => executeLiveAutomation('ticket_created', payload));
  EventBus.subscribe('conversation:created', (payload) => executeLiveAutomation('conversation_created', payload));
  EventBus.subscribe('ticket:escalated', (payload) => executeLiveAutomation('ticket_escalated', payload));
}
