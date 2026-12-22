/**
 * @file server/api/routes/macros.ts
 * Canned Responses, Quick Macros & Guided End-to-End Scenario Runner Routes
 */

import { Router, Request, Response } from 'express';
import { db, type MacroRecord } from '../../db/store.ts';
import { assertPermission } from '../../core/rbac.ts';
import { currentActor } from '../../core/identity.ts';
import { EventBus } from '../../core/events.ts';
import type { UnifiedMessage } from '../../core/types.ts';

export function registerMacroRoutes(apiRouter: Router): void {
  apiRouter.get('/macros', (_req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'conversation.read');
    res.json({ success: true, data: db.getMacros(currentActor.organizationId) });
  });

  apiRouter.post('/macros', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'settings.manage');
    const { id: requestedId, shortcut, title, category, text, actions } = req.body || {};
    if (!shortcut || !title || !text) {
      res.status(400).json({ success: false, error: { message: 'Shortcut, title, and text required' } });
      return;
    }
    const id =
      typeof requestedId === 'string' && requestedId.trim() !== ''
        ? requestedId.trim()
        : `macro-${Date.now().toString(36)}`;
    const newMacro: MacroRecord = {
      id,
      organizationId: currentActor.organizationId,
      shortcut: shortcut.startsWith('/') ? shortcut : `/${shortcut}`,
      title,
      category: category || 'عام',
      text,
      actions,
    };
    db.saveMacro(currentActor.organizationId, newMacro);
    res.json({ success: true, data: newMacro });
  });

  apiRouter.post('/macros/:id/execute', async (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'conversation.reply');
    const { conversationId } = req.body || {};
    const macro = db.getMacro(currentActor.organizationId, req.params.id);
    if (!macro) {
      res.status(404).json({ success: false, error: { message: 'Macro not found' } });
      return;
    }

    const conv = db.conversations.get(conversationId);
    if (!conv || conv.organizationId !== currentActor.organizationId) {
      res.status(404).json({ success: false, error: { message: 'Conversation not found' } });
      return;
    }

    const msgId = `msg-mcr-${Date.now().toString(36)}`;
    const now = new Date().toISOString();
    const msg: UnifiedMessage = {
      id: msgId,
      organizationId: currentActor.organizationId,
      conversationId: conv.id,
      customerId: conv.customerId,
      channel: conv.channel,
      direction: 'outbound',
      type: 'text',
      body: macro.text,
      sender: {
        id: currentActor.userId,
        type: 'agent',
        name: currentActor.name,
      },
      status: 'delivered',
      metadata: {},
      createdAt: now,
    };
    db.messages.set(msgId, msg);

    if (macro.actions?.setPriority) {
      conv.priority = macro.actions.setPriority as any;
    }
    if (macro.actions?.setStatus) {
      conv.status = macro.actions.setStatus as any;
    }
    conv.lastMessageAt = now;

    db.schedulePersist();
    EventBus.publish('message:new', { conversationId: conv.id, message: msg });
    EventBus.publish('conversation:updated', conv);

    res.json({
      success: true,
      data: {
        macro,
        message: msg,
        conversation: conv,
      },
    });
  });

  // Guided End-to-End Operational Scenario Runner
  apiRouter.post('/demo/run-scenario', async (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'ticket.create');
    const scenarioType = req.body?.scenarioType || 'vip_billing_dispute';
    const now = new Date().toISOString();

    const phone = '+966500998811';
    let cust = Array.from(db.customers.values()).find(
      (c) => c.organizationId === currentActor.organizationId && c.phone === phone
    );
    if (!cust) {
      const custId = `cust-scenario-${Date.now().toString(36)}`;
      cust = {
        id: custId,
        organizationId: currentActor.organizationId,
        name: 'سلطان القحطاني (عميل VIP)',
        phone,
        email: 'sultan.vip@madar.sa',
        customerTier: 'vip',
        lifetimeValue: 14500,
        tags: ['كبار_العملاء_VIP', 'فايبر_أعمال', 'سيناريو_تفاعلي'],
        customFields: { contractType: 'Enterprise Dedicated Fiber' },
        createdAt: now,
        updatedAt: now,
      };
      db.customers.set(custId, cust);
    }

    const convId = `conv-scenario-${Date.now().toString(36)}`;
    const conv = {
      id: convId,
      organizationId: currentActor.organizationId,
      customerId: cust.id,
      channel: 'whatsapp' as const,
      status: 'open' as const,
      priority: 'urgent' as const,
      sentiment: 'negative' as const,
      intent: 'billing_dispute',
      assignedAgentId: currentActor.userId,
      lastMessageAt: now,
      createdAt: now,
      updatedAt: now,
    };
    db.conversations.set(convId, conv);

    const msg1Id = `msg-scen-1-${Date.now().toString(36)}`;
    const msg1: UnifiedMessage = {
      id: msg1Id,
      organizationId: currentActor.organizationId,
      conversationId: convId,
      customerId: cust.id,
      channel: 'whatsapp',
      direction: 'inbound',
      type: 'text',
      body: 'السلام عليكم، ظهرت رسوم تجديد مكررة على اشتراك الألياف البصرية للفرع الرئيسي، أرجو المعالجة الفورية وفق اتفاقية مستوى الخدمة.',
      sender: { id: cust.id, type: 'customer', name: cust.name },
      status: 'delivered',
      metadata: {},
      createdAt: now,
    };
    db.messages.set(msg1Id, msg1);

    const num = Math.floor(1000 + Math.random() * 9000);
    const ticketId = `TICK-${num}`;
    const newTicket = {
      id: ticketId,
      ticketNumber: num,
      organizationId: currentActor.organizationId,
      customerId: cust.id,
      conversationId: convId,
      title: 'نزاع فوترة وتكرار رسوم اشتراك الألياف البصرية (VIP)',
      description: 'نزاع فوترة وتكرار رسوم اشتراك الألياف البصرية للفرع الرئيسي، يتطلب مراجعة فورية وتطبيق سياسات التعويض المعتمدة.',
      category: 'الفوترة والمطالبات المالية',
      priority: 'urgent' as const,
      status: 'new' as const,
      assignedAgentId: currentActor.userId,
      slaDueAt: new Date(Date.now() + 2 * 3600000).toISOString(),
      slaStatus: 'healthy' as const,
      createdAt: now,
      updatedAt: now,
    };
    db.tickets.set(ticketId, newTicket);

    db.schedulePersist();
    EventBus.publish('message:new', { conversationId: convId, message: msg1 });
    EventBus.publish('conversation:updated', conv);
    EventBus.publish('ticket:created', newTicket);

    res.json({
      success: true,
      data: {
        scenario: scenarioType,
        conversationId: convId,
        customerId: cust.id,
        ticketId: newTicket.id,
        customerName: cust.name,
        messageText: msg1.body,
      },
    });
  });
}
