/**
 * @file server/api/routes/tickets.ts
 * Tickets & SLA Engine Routes (CRUD, Escalate, Comments, Assign, Resolve, Reopen)
 */

import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import { db } from '../../db/store.ts';
import { AuditLogger } from '../../core/audit.ts';
import { assertPermission } from '../../core/rbac.ts';
import { currentActor } from '../../core/identity.ts';
import { EventBus } from '../../core/events.ts';
import type { UUID, Ticket } from '../../core/types.ts';

const handleTicketUpdate = async (req: Request, res: Response) => {
  assertPermission(currentActor.role, [], 'ticket.update');
  const ticket = db.tickets.get(req.params.id);
  if (!ticket || ticket.organizationId !== currentActor.organizationId) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ticket not found' } });
    return;
  }

  const { status, assignedAgentId, priority, category, title, description } = req.body || {};
  const allowedStatuses = ['new', 'open', 'in_progress', 'pending', 'pending_customer', 'waiting_on_customer', 'escalated', 'resolved', 'closed'];
  const allowedPriorities = ['low', 'medium', 'high', 'urgent'];
  if (status !== undefined && !allowedStatuses.includes(status)) {
    res.status(400).json({ success: false, error: { code: 'INVALID_INPUT', message: 'Invalid ticket status value' } });
    return;
  }
  if (priority !== undefined && !allowedPriorities.includes(priority)) {
    res.status(400).json({ success: false, error: { code: 'INVALID_INPUT', message: 'Invalid ticket priority value' } });
    return;
  }
  if (status) ticket.status = status;
  if (assignedAgentId !== undefined) ticket.assignedAgentId = assignedAgentId;
  if (priority) ticket.priority = priority;
  if (category) ticket.category = category;
  if (title) ticket.title = String(title).slice(0, 500);
  if (description) ticket.description = String(description).slice(0, 5000);
  ticket.updatedAt = new Date().toISOString();

  db.schedulePersist();
  EventBus.publish('ticket:updated', ticket);

  await AuditLogger.log({
    organizationId: currentActor.organizationId,
    actorId: currentActor.userId,
    actorType: 'user',
    action: 'ticket.update',
    entityType: 'ticket',
    entityId: ticket.id,
    afterState: { status: ticket.status, assignedAgentId: ticket.assignedAgentId },
  });

  res.json({ success: true, data: ticket });
};

export function registerTicketRoutes(apiRouter: Router): void {
  apiRouter.get('/tickets', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'ticket.read');
    const status = req.query.status as string;
    let tickets = db.getTickets(currentActor.organizationId);

    if (status && status !== 'all') {
      tickets = tickets.filter((t) => t.status === status);
    }

    const enriched = tickets.map((t) => {
      const cust = db.customers.get(t.customerId);
      const agt = t.assignedAgentId ? db.agents.get(t.assignedAgentId) : undefined;
      const agtUser = agt ? db.users.get(agt.userId) : undefined;
      return {
        ...t,
        customerName: cust?.name || 'عميل غير مسجل',
        customerPhone: cust?.phone,
        assignedAgentName: agtUser?.fullName || 'غير معين',
      };
    });

    res.json({ success: true, data: enriched });
  });

  apiRouter.post('/tickets', async (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'ticket.create');
    const { customerId, title, description, priority, category } = req.body || {};
    if (!title || typeof title !== 'string' || title.trim().length === 0 || title.length > 500) {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_INPUT', message: 'Ticket title is required and must be a non-empty string' },
      });
      return;
    }
    const validPriorities = ['low', 'medium', 'high', 'urgent'] as const;
    if (priority !== undefined && !validPriorities.includes(priority)) {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_INPUT', message: 'Invalid priority value' },
      });
      return;
    }
    if (customerId !== undefined && customerId !== null && customerId !== '') {
      const cust = db.customers.get(String(customerId));
      if (cust && cust.organizationId !== currentActor.organizationId) {
        res.status(404).json({
          success: false,
          error: { code: 'NOT_FOUND', message: 'Customer not found in current organization' },
        });
        return;
      }
    }
    const slaPrio = (priority as 'low' | 'medium' | 'high' | 'urgent') || 'medium';
    const slaPolicy = Array.from(db.slaPolicies.values()).find((p) => p.priority === slaPrio);

    const ticketId: UUID = crypto.randomUUID();
    const newTicket: Ticket = {
      id: ticketId,
      organizationId: currentActor.organizationId,
      ticketNumber: 2000 + db.tickets.size + 1,
      customerId: customerId || 'cust-auto-001',
      title: title.trim(),
      description: typeof description === 'string' ? description : '',
      status: 'new',
      priority: slaPrio,
      category: category || 'استفسار عام',
      firstResponseDueAt: new Date(Date.now() + (slaPolicy?.firstResponseTimeMinutes || 30) * 60000).toISOString(),
      resolutionDueAt: new Date(Date.now() + (slaPolicy?.resolutionTimeMinutes || 720) * 60000).toISOString(),
      slaStatus: 'healthy',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    db.tickets.set(newTicket.id, newTicket);
    db.schedulePersist();
    EventBus.publish('ticket:created', newTicket);

    await AuditLogger.log({
      organizationId: currentActor.organizationId,
      actorId: currentActor.userId,
      actorType: 'user',
      action: 'ticket.create',
      entityType: 'ticket',
      entityId: newTicket.id,
      afterState: { ticketNumber: newTicket.ticketNumber, priority: slaPrio },
    });

    res.json({ success: true, data: newTicket });
  });

  apiRouter.post('/tickets/:id/escalate', async (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'ticket.escalate');
    const ticket = db.tickets.get(req.params.id);
    if (!ticket || ticket.organizationId !== currentActor.organizationId) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ticket not found' } });
      return;
    }

    ticket.priority = 'urgent';
    ticket.slaStatus = 'at_risk';
    ticket.updatedAt = new Date().toISOString();

    db.schedulePersist();
    EventBus.publish('ticket:updated', ticket);

    await AuditLogger.log({
      organizationId: currentActor.organizationId,
      actorId: currentActor.userId,
      actorType: 'user',
      action: 'ticket.escalate',
      entityType: 'ticket',
      entityId: ticket.id,
      reason: req.body.reason || 'Escalated by supervisor request',
    });

    res.json({ success: true, data: ticket });
  });

  apiRouter.put('/tickets/:id', handleTicketUpdate);
  apiRouter.put('/tickets/:id/status', handleTicketUpdate);

  apiRouter.post('/tickets/:id/comments', async (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'ticket.update');
    const ticket = db.tickets.get(req.params.id);
    if (!ticket || ticket.organizationId !== currentActor.organizationId) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ticket not found' } });
    }

    const { content, isInternal } = req.body || {};
    if (!content || typeof content !== 'string' || content.trim().length === 0) {
      return res.status(400).json({ success: false, error: { code: 'INVALID_INPUT', message: 'Comment content is required' } });
    }

    const author = db.users.get(currentActor.userId);
    const comment = db.saveTicketComment({
      id: crypto.randomUUID(),
      organizationId: currentActor.organizationId,
      ticketId: ticket.id,
      authorId: currentActor.userId,
      authorName: author?.fullName || 'الموظف المسجل',
      isInternal: isInternal !== false,
      content: content.trim(),
      createdAt: new Date().toISOString(),
    });

    EventBus.publish('ticket:comment_added', { ticketId: ticket.id, commentId: comment.id });

    await AuditLogger.log({
      organizationId: currentActor.organizationId,
      actorId: currentActor.userId,
      actorType: 'user',
      action: 'ticket.comment_add',
      entityType: 'ticket',
      entityId: ticket.id,
      afterState: { commentId: comment.id, isInternal: comment.isInternal },
    });

    res.status(201).json({ success: true, data: comment });
  });

  apiRouter.get('/tickets/:id/comments', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'ticket.read');
    const ticket = db.tickets.get(req.params.id);
    if (!ticket || ticket.organizationId !== currentActor.organizationId) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ticket not found' } });
    }

    const comments = db.getTicketComments(currentActor.organizationId, ticket.id);
    res.json({ success: true, data: comments });
  });

  apiRouter.post('/tickets/:id/assign', async (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'ticket.update');
    const ticket = db.tickets.get(req.params.id);
    if (!ticket || ticket.organizationId !== currentActor.organizationId) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ticket not found' } });
    }

    const { agentId, teamId } = req.body || {};
    ticket.assignedAgentId = agentId || undefined;
    ticket.teamId = teamId || undefined;
    ticket.updatedAt = new Date().toISOString();
    db.tickets.set(ticket.id, ticket);
    db.schedulePersist();

    EventBus.publish('ticket:assigned', { ticketId: ticket.id, agentId, teamId });

    await AuditLogger.log({
      organizationId: currentActor.organizationId,
      actorId: currentActor.userId,
      actorType: 'user',
      action: 'ticket.assign',
      entityType: 'ticket',
      entityId: ticket.id,
      afterState: { assignedAgentId: ticket.assignedAgentId, teamId: ticket.teamId },
    });

    res.json({ success: true, data: ticket });
  });

  apiRouter.post('/tickets/:id/resolve', async (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'ticket.update');
    const ticket = db.tickets.get(req.params.id);
    if (!ticket || ticket.organizationId !== currentActor.organizationId) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ticket not found' } });
    }

    const { resolutionSummary, disposition } = req.body || {};
    ticket.status = 'resolved';
    ticket.resolvedAt = new Date().toISOString();
    ticket.updatedAt = new Date().toISOString();
    db.tickets.set(ticket.id, ticket);
    db.schedulePersist();

    EventBus.publish('ticket:resolved', { ticketId: ticket.id, resolutionSummary, disposition });

    await AuditLogger.log({
      organizationId: currentActor.organizationId,
      actorId: currentActor.userId,
      actorType: 'user',
      action: 'ticket.resolve',
      entityType: 'ticket',
      entityId: ticket.id,
      afterState: { status: 'resolved', resolutionSummary },
    });

    res.json({ success: true, data: ticket });
  });

  apiRouter.post('/tickets/:id/reopen', async (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'ticket.update');
    const ticket = db.tickets.get(req.params.id);
    if (!ticket || ticket.organizationId !== currentActor.organizationId) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ticket not found' } });
    }

    const { justification } = req.body || {};
    ticket.status = 'in_progress';
    ticket.resolvedAt = undefined;
    ticket.updatedAt = new Date().toISOString();
    db.tickets.set(ticket.id, ticket);
    db.schedulePersist();

    EventBus.publish('ticket:reopened', { ticketId: ticket.id, justification });

    await AuditLogger.log({
      organizationId: currentActor.organizationId,
      actorId: currentActor.userId,
      actorType: 'user',
      action: 'ticket.reopen',
      entityType: 'ticket',
      entityId: ticket.id,
      reason: justification || 'Customer or supervisor requested ticket reopening',
      afterState: { status: 'in_progress' },
    });

    res.json({ success: true, data: ticket });
  });
}
