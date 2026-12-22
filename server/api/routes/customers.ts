/**
 * @file server/api/routes/customers.ts
 * CRM & Customer 360 Core Routes (CRUD, Timeline, Notes, Duplicates, Follow-Ups, Export)
 */

import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import { db } from '../../db/store.ts';
import { AuditLogger } from '../../core/audit.ts';
import { assertPermission } from '../../core/rbac.ts';
import { currentActor } from '../../core/identity.ts';
import { EventBus } from '../../core/events.ts';
import type { UUID, Customer } from '../../core/types.ts';

export function registerCustomerRoutes(apiRouter: Router): void {
  apiRouter.get('/customers', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'customer.read');
    const search = ((req.query.search as string) || '').toLowerCase();
    const tier = req.query.tier as string;
    let list = db.getCustomers(currentActor.organizationId);

    if (search) {
      list = list.filter(
        (c) =>
          c.name.toLowerCase().includes(search) ||
          (c.phone && c.phone.includes(search)) ||
          (c.email && c.email.includes(search))
      );
    }
    if (tier && tier !== 'all') {
      list = list.filter((c) => c.customerTier === tier);
    }

    res.json({ success: true, data: list, count: list.length });
  });

  apiRouter.get('/customers/:id', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'customer.read');
    const customer = db.customers.get(req.params.id);
    if (!customer || customer.organizationId !== currentActor.organizationId) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Customer not found' } });
      return;
    }

    const channels = Array.from(db.customerChannels.values()).filter((c) => c.customerId === customer.id);
    const agent = customer.assignedAgentId ? db.agents.get(customer.assignedAgentId) : undefined;
    const agentUser = agent ? db.users.get(agent.userId) : undefined;

    res.json({
      success: true,
      data: {
        ...customer,
        channels,
        assignedAgentName: agentUser?.fullName,
      },
    });
  });

  apiRouter.get('/customers/:id/timeline', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'customer.read');
    const customerId = req.params.id;
    const customer = db.customers.get(customerId);
    if (!customer || customer.organizationId !== currentActor.organizationId) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Customer not found' } });
      return;
    }

    const customerCalls = db.getCalls(currentActor.organizationId).filter((c) => c.customerId === customerId);
    const customerConvs = db.getConversations(currentActor.organizationId).filter((c) => c.customerId === customerId);
    const customerTickets = db.getTickets(currentActor.organizationId).filter((t) => t.customerId === customerId);

    const timeline = [
      ...customerCalls.map((c) => ({
        id: c.id,
        type: 'call' as const,
        title: `مكالمة هاتفية (${c.direction === 'inbound' ? 'واردة' : 'صادرة'})`,
        description: c.aiSummary || `مدة المكالمة: ${c.durationSeconds} ثانية - الحالة: ${c.disposition || c.status}`,
        sentiment: c.aiSentiment || 'neutral',
        timestamp: c.startedAt,
      })),
      ...customerConvs.map((cv) => ({
        id: cv.id,
        type: 'conversation' as const,
        title: `محادثة ${cv.channel.toUpperCase()}: ${cv.subject || 'استفسار'}`,
        description: `الأولوية: ${cv.priority} | الحالة: ${cv.status}`,
        sentiment: cv.sentiment,
        timestamp: cv.lastMessageAt,
      })),
      ...customerTickets.map((t) => ({
        id: t.id,
        type: 'ticket' as const,
        title: `تذكرة دعم #${t.ticketNumber}: ${t.title}`,
        description: `الفئة: ${t.category} | SLA: ${t.slaStatus}`,
        sentiment: t.priority === 'urgent' ? 'negative' : 'neutral',
        timestamp: t.createdAt,
      })),
    ].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    res.json({ success: true, data: timeline });
  });

  apiRouter.post('/customers', async (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'customer.create');
    const { name, email, phone, customerTier, city, tags, customFields, assignedAgentId, forceCreate } = req.body || {};
    if (!name || typeof name !== 'string' || name.trim().length === 0) {
      return res.status(400).json({
        success: false,
        error: { code: 'INVALID_INPUT', message: 'Customer name is required and must be a non-empty string' },
      });
    }

    const normalizedPhone = phone ? String(phone).replace(/\s+/g, '') : undefined;
    if (!forceCreate) {
      const existing = Array.from(db.customers.values()).find(
        (c) =>
          c.organizationId === currentActor.organizationId &&
          ((normalizedPhone && c.phone && c.phone.replace(/\s+/g, '') === normalizedPhone) ||
            (email && c.email && c.email.toLowerCase() === String(email).trim().toLowerCase()))
      );
      if (existing) {
        return res.status(409).json({
          success: false,
          error: {
            code: 'CUSTOMER_ALREADY_EXISTS',
            message: 'A customer with this phone or email already exists in this organization',
            duplicateCustomerId: existing.id,
          },
        });
      }
    }

    const id: UUID = crypto.randomUUID();
    const validTier = ['standard', 'priority', 'vip'].includes(customerTier) ? customerTier : 'standard';
    const newCustomer: Customer = {
      id,
      organizationId: currentActor.organizationId,
      name: name.trim(),
      email: email ? String(email).trim().toLowerCase() : undefined,
      phone: normalizedPhone,
      customerTier: validTier,
      lifetimeValue: 0,
      assignedAgentId: assignedAgentId || undefined,
      tags: Array.isArray(tags) ? tags.map(String) : [],
      customFields: {
        ...(typeof customFields === 'object' && customFields !== null ? customFields : {}),
        city: city || 'القاهرة',
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    db.customers.set(id, newCustomer);
    db.schedulePersist();
    EventBus.publish('customer:created', newCustomer);

    await AuditLogger.log({
      organizationId: currentActor.organizationId,
      actorId: currentActor.userId,
      actorType: 'user',
      action: 'customer.create',
      entityType: 'customer',
      entityId: id,
      afterState: { name: newCustomer.name, phone: newCustomer.phone, customerTier: newCustomer.customerTier },
    });

    res.status(201).json({ success: true, data: newCustomer });
  });

  apiRouter.put('/customers/:id', async (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'customer.update');
    const customer = db.customers.get(req.params.id);
    if (!customer || customer.organizationId !== currentActor.organizationId) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Customer not found' } });
    }

    const { name, email, phone, customerTier, city, tags, customFields, assignedAgentId } = req.body || {};
    if (name !== undefined) customer.name = String(name).trim();
    if (email !== undefined) customer.email = String(email).trim().toLowerCase();
    if (phone !== undefined) customer.phone = String(phone).replace(/\s+/g, '');
    if (customerTier && ['standard', 'priority', 'vip'].includes(customerTier)) customer.customerTier = customerTier;
    if (assignedAgentId !== undefined) customer.assignedAgentId = assignedAgentId || undefined;
    if (Array.isArray(tags)) customer.tags = tags.map(String);
    if (city !== undefined || customFields !== undefined) {
      customer.customFields = {
        ...(customer.customFields || {}),
        ...(typeof customFields === 'object' && customFields !== null ? customFields : {}),
        ...(city !== undefined ? { city } : {}),
      };
    }
    customer.updatedAt = new Date().toISOString();

    db.customers.set(customer.id, customer);
    db.schedulePersist();

    await AuditLogger.log({
      organizationId: currentActor.organizationId,
      actorId: currentActor.userId,
      actorType: 'user',
      action: 'customer.update',
      entityType: 'customer',
      entityId: customer.id,
      afterState: { name: customer.name, customerTier: customer.customerTier },
    });

    res.json({ success: true, data: customer });
  });

  apiRouter.post('/customers/:id/notes', async (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'customer.update');
    const customer = db.customers.get(req.params.id);
    if (!customer || customer.organizationId !== currentActor.organizationId) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Customer not found' } });
    }

    const { content } = req.body || {};
    if (!content || typeof content !== 'string' || content.trim().length === 0) {
      return res.status(400).json({ success: false, error: { code: 'INVALID_INPUT', message: 'Note content is required' } });
    }

    const author = db.users.get(currentActor.userId);
    const note = db.saveCustomerNote({
      id: crypto.randomUUID(),
      organizationId: currentActor.organizationId,
      customerId: customer.id,
      authorId: currentActor.userId,
      authorName: author?.fullName || 'الموظف المسؤول',
      content: content.trim(),
      createdAt: new Date().toISOString(),
    });

    EventBus.publish('customer:note_added', { customerId: customer.id, noteId: note.id });

    await AuditLogger.log({
      organizationId: currentActor.organizationId,
      actorId: currentActor.userId,
      actorType: 'user',
      action: 'customer.note_add',
      entityType: 'customer',
      entityId: customer.id,
      afterState: { noteId: note.id },
    });

    res.status(201).json({ success: true, data: note });
  });

  apiRouter.get('/customers/:id/notes', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'customer.read');
    const customer = db.customers.get(req.params.id);
    if (!customer || customer.organizationId !== currentActor.organizationId) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Customer not found' } });
    }
    const notes = db.getCustomerNotes(currentActor.organizationId, customer.id);
    res.json({ success: true, data: notes });
  });

  apiRouter.post('/customers/detect-duplicates', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'customer.read');
    const { name, phone, email } = req.body || {};
    const allCustomers = db.getCustomers(currentActor.organizationId);
    const cleanPhone = phone ? String(phone).replace(/[^0-9]/g, '') : '';
    const cleanEmail = email ? String(email).trim().toLowerCase() : '';
    const cleanName = name ? String(name).trim().toLowerCase() : '';

    const matches = allCustomers
      .map((cust) => {
        let score = 0;
        const reasons: string[] = [];
        const custPhoneClean = cust.phone ? cust.phone.replace(/[^0-9]/g, '') : '';
        if (cleanPhone && custPhoneClean) {
          if (cleanPhone === custPhoneClean || (cleanPhone.length >= 9 && custPhoneClean.endsWith(cleanPhone.slice(-9)))) {
            score += 60;
            reasons.push('تطابق رقم الهاتف (Phone match)');
          }
        }
        if (cleanEmail && cust.email && cust.email.toLowerCase() === cleanEmail) {
          score += 40;
          reasons.push('تطابق البريد الإلكتروني (Email match)');
        }
        if (cleanName && cust.name.toLowerCase() === cleanName) {
          score += 30;
          reasons.push('تطابق الاسم بالكامل (Full name match)');
        } else if (cleanName && (cust.name.toLowerCase().includes(cleanName) || cleanName.includes(cust.name.toLowerCase()))) {
          score += 15;
          reasons.push('تشابه جزئي في الاسم (Partial name match)');
        }
        return { customer: cust, score: Math.min(100, score), reasons };
      })
      .filter((m) => m.score >= 30)
      .sort((a, b) => b.score - a.score);

    res.json({ success: true, data: matches, count: matches.length });
  });

  apiRouter.post('/customers/:id/follow-up', async (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'customer.update');
    const customer = db.customers.get(req.params.id);
    if (!customer || customer.organizationId !== currentActor.organizationId) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Customer not found' } });
    }

    const { dueAt, reason, priority, assignedAgentId } = req.body || {};
    if (!dueAt || !reason) {
      return res.status(400).json({ success: false, error: { code: 'INVALID_INPUT', message: 'dueAt and reason are required' } });
    }

    const followUp = db.saveCustomerFollowUp({
      id: crypto.randomUUID(),
      organizationId: currentActor.organizationId,
      customerId: customer.id,
      assignedAgentId: assignedAgentId || customer.assignedAgentId,
      dueAt: new Date(dueAt).toISOString(),
      priority: ['low', 'medium', 'high', 'urgent'].includes(priority) ? priority : 'medium',
      reason: String(reason).trim(),
      status: 'pending',
      createdAt: new Date().toISOString(),
    });

    EventBus.publish('customer:follow_up_scheduled', followUp);

    await AuditLogger.log({
      organizationId: currentActor.organizationId,
      actorId: currentActor.userId,
      actorType: 'user',
      action: 'customer.follow_up_create',
      entityType: 'customer',
      entityId: customer.id,
      afterState: { followUpId: followUp.id, dueAt: followUp.dueAt },
    });

    res.status(201).json({ success: true, data: followUp });
  });

  apiRouter.get('/customers/:id/follow-ups', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'customer.read');
    const customer = db.customers.get(req.params.id);
    if (!customer || customer.organizationId !== currentActor.organizationId) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Customer not found' } });
    }
    const followUps = db.getCustomerFollowUps(currentActor.organizationId, customer.id);
    res.json({ success: true, data: followUps });
  });

  apiRouter.get('/customers-export', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'customer.read');
    const customers = db.getCustomers(currentActor.organizationId);
    const format = req.query.format === 'csv' ? 'csv' : 'json';

    if (format === 'csv') {
      const headers = ['المعرف', 'الاسم', 'الهاتف', 'البريد', 'الفئة', 'المدينة', 'القيمة التاريخية', 'تاريخ الإنشاء'];
      const rows = customers.map((c) => [
        c.id,
        `"${c.name.replace(/"/g, '""')}"`,
        `"${c.phone || ''}"`,
        `"${c.email || ''}"`,
        c.customerTier,
        `"${(c.customFields as any)?.city || ''}"`,
        c.lifetimeValue,
        c.createdAt,
      ]);
      const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="customers-export.csv"');
      return res.send(csvContent);
    }

    res.json({ success: true, data: customers, count: customers.length, exportedAt: new Date().toISOString() });
  });
}
