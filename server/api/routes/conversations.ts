/**
 * @file server/api/routes/conversations.ts
 * Omnichannel Conversations & Unified Inbox Routes
 */

import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import { db } from '../../db/store.ts';
import { AuditLogger } from '../../core/audit.ts';
import { assertPermission } from '../../core/rbac.ts';
import { currentActor } from '../../core/identity.ts';
import { EventBus } from '../../core/events.ts';
import type { UUID, Conversation, UnifiedMessage } from '../../core/types.ts';

interface ViewerInfo {
  agentId: string;
  agentName: string;
  lastSeenAt: number;
  isTyping: boolean;
}

// In-memory collision prevention state (TTL 15 seconds)
const activeConversationViewers = new Map<string, ViewerInfo[]>();

const handleConversationReply = async (req: Request, res: Response) => {
  assertPermission(currentActor.role, [], 'conversation.reply');
  const convId = req.params.id;
  const rawBody = req.body?.body ?? req.body?.text ?? '';
  if (typeof rawBody !== 'string' || rawBody.trim().length === 0 || rawBody.length > 4000) {
    res.status(400).json({
      success: false,
      error: { code: 'INVALID_INPUT', message: 'Message body must be a non-empty string up to 4000 characters' },
    });
    return;
  }
  const bodyText = rawBody.trim();
  const isInternalNote = !!req.body.isInternalNote;
  const conv = db.conversations.get(convId);

  if (!conv || conv.organizationId !== currentActor.organizationId) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Conversation not found' } });
    return;
  }

  const msgId: UUID = crypto.randomUUID();
  const newMessage: UnifiedMessage = {
    id: msgId,
    organizationId: currentActor.organizationId,
    conversationId: convId,
    customerId: conv.customerId,
    channel: conv.channel,
    direction: isInternalNote ? 'internal_note' : 'outbound',
    type: 'text',
    body: bodyText,
    sender: {
      id: currentActor.userId,
      type: 'agent',
      name: currentActor.name,
    },
    status: 'delivered',
    metadata: { sentByRole: currentActor.role },
    createdAt: new Date().toISOString(),
  };

  db.messages.set(newMessage.id, newMessage);
  conv.lastMessageAt = newMessage.createdAt;
  conv.updatedAt = newMessage.createdAt;

  db.schedulePersist();
  EventBus.publish('message:new', { conversationId: conv.id, message: newMessage });

  await AuditLogger.log({
    organizationId: currentActor.organizationId,
    actorId: currentActor.userId,
    actorType: 'agent',
    action: isInternalNote ? 'conversation.note' : 'conversation.reply',
    entityType: 'message',
    entityId: msgId,
    afterState: { bodyLength: bodyText.length, channel: conv.channel },
  });

  res.json({ success: true, data: newMessage });
};

export function registerConversationRoutes(apiRouter: Router): void {
  apiRouter.get('/conversations', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'conversation.read');
    const channel = req.query.channel as string;
    const status = req.query.status as string;
    let list = db.getConversations(currentActor.organizationId);

    if (channel && channel !== 'all') {
      list = list.filter((c) => c.channel === channel);
    }
    if (status && status !== 'all') {
      list = list.filter((c) => c.status === status);
    }

    const enriched = list.map((c) => {
      const cust = db.customers.get(c.customerId);
      const msgs = db.getMessages(currentActor.organizationId, c.id);
      const lastMsg = msgs[msgs.length - 1];
      return {
        ...c,
        customerName: cust?.name || 'عميل غير مسجل',
        customerTier: cust?.customerTier || 'standard',
        customerPhone: cust?.phone,
        latestMessageSnippet: lastMsg?.body || 'لا توجد رسائل',
        unreadCount: c.status === 'open' ? 1 : 0,
      };
    });

    res.json({ success: true, data: enriched });
  });

  apiRouter.get('/conversations/:id/messages', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'conversation.read');
    const conv = db.conversations.get(req.params.id);
    if (!conv || conv.organizationId !== currentActor.organizationId) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Conversation not found' } });
      return;
    }
    const messages = db.getMessages(currentActor.organizationId, req.params.id);
    res.json({ success: true, data: messages });
  });

  apiRouter.post('/conversations/:id/reply', handleConversationReply);
  apiRouter.post('/conversations/:id/messages', handleConversationReply);

  apiRouter.post('/conversations', async (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'conversation.reply');
    const { customerId, channel, subject, priority } = req.body || {};
    if (!customerId) {
      return res.status(400).json({ success: false, error: { code: 'INVALID_INPUT', message: 'customerId is required' } });
    }
    const customer = db.customers.get(customerId);
    if (!customer || customer.organizationId !== currentActor.organizationId) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Customer not found' } });
    }

    const validChannels = ['whatsapp', 'webchat', 'voice', 'email', 'messenger', 'instagram', 'sms', 'telegram'];
    const chn = validChannels.includes(channel) ? channel : 'webchat';
    const convId: UUID = crypto.randomUUID();
    const newConv: Conversation = {
      id: convId,
      organizationId: currentActor.organizationId,
      customerId: customer.id,
      channel: chn as any,
      status: 'open',
      priority: ['low', 'medium', 'high', 'urgent'].includes(priority) ? priority : 'medium',
      subject: subject || `محادثة جديدة عبر ${chn.toUpperCase()}`,
      sentiment: 'neutral',
      lastMessageAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    db.conversations.set(convId, newConv);
    db.schedulePersist();
    EventBus.publish('conversation:created', newConv);

    await AuditLogger.log({
      organizationId: currentActor.organizationId,
      actorId: currentActor.userId,
      actorType: 'user',
      action: 'conversation.create',
      entityType: 'conversation',
      entityId: convId,
      afterState: { customerId: customer.id, channel: chn },
    });

    res.status(201).json({ success: true, data: newConv });
  });

  apiRouter.put('/conversations/:id/status', async (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'conversation.close');
    const conv = db.conversations.get(req.params.id);
    if (!conv || conv.organizationId !== currentActor.organizationId) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Conversation not found' } });
    }

    const { status } = req.body || {};
    const validStatuses = ['queued', 'open', 'pending', 'resolved', 'closed'] as const;
    if (!status || !validStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        error: { code: 'INVALID_INPUT', message: 'Valid status required: queued, open, pending, resolved, closed' },
      });
    }

    const previousStatus = conv.status;
    conv.status = status;
    conv.updatedAt = new Date().toISOString();
    db.conversations.set(conv.id, conv);
    db.schedulePersist();

    EventBus.publish('conversation:status_changed', { conversationId: conv.id, status, previousStatus });

    await AuditLogger.log({
      organizationId: currentActor.organizationId,
      actorId: currentActor.userId,
      actorType: 'user',
      action: 'conversation.status_change',
      entityType: 'conversation',
      entityId: conv.id,
      beforeState: { status: previousStatus },
      afterState: { status },
    });

    res.json({ success: true, data: conv });
  });

  apiRouter.put('/conversations/:id/assign', async (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'conversation.assign');
    const conv = db.conversations.get(req.params.id);
    if (!conv || conv.organizationId !== currentActor.organizationId) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Conversation not found' } });
    }

    const { agentId, teamId } = req.body || {};
    conv.assignedAgentId = agentId || undefined;
    conv.assignedTeamId = teamId || undefined;
    conv.updatedAt = new Date().toISOString();
    db.conversations.set(conv.id, conv);
    db.schedulePersist();

    EventBus.publish('conversation:assigned', { conversationId: conv.id, agentId, teamId });

    await AuditLogger.log({
      organizationId: currentActor.organizationId,
      actorId: currentActor.userId,
      actorType: 'user',
      action: 'conversation.assign',
      entityType: 'conversation',
      entityId: conv.id,
      afterState: { assignedAgentId: conv.assignedAgentId, assignedTeamId: conv.assignedTeamId },
    });

    res.json({ success: true, data: conv });
  });

  apiRouter.post('/conversations/:id/heartbeat', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'conversation.read');
    const convId = req.params.id;
    const conv = db.conversations.get(convId);
    if (!conv || conv.organizationId !== currentActor.organizationId) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Conversation not found' } });
    }

    const { isTyping } = req.body || {};
    const now = Date.now();
    const currentAgentId = currentActor.userId;
    const currentAgentName = currentActor.name;

    const viewers = (activeConversationViewers.get(convId) || []).filter((v) => now - v.lastSeenAt < 15000);
    const idx = viewers.findIndex((v) => v.agentId === currentAgentId);
    if (idx >= 0) {
      viewers[idx].lastSeenAt = now;
      viewers[idx].isTyping = !!isTyping;
    } else {
      viewers.push({
        agentId: currentAgentId,
        agentName: currentAgentName,
        lastSeenAt: now,
        isTyping: !!isTyping,
      });
    }
    activeConversationViewers.set(convId, viewers);

    const otherViewers = viewers.filter((v) => v.agentId !== currentAgentId);
    const isCollisionRisk = otherViewers.length > 0;
    const typingAgents = otherViewers.filter((v) => v.isTyping).map((v) => v.agentName);

    res.json({
      success: true,
      data: {
        activeViewersCount: viewers.length,
        isCollisionRisk,
        otherViewers: otherViewers.map((v) => ({ agentId: v.agentId, agentName: v.agentName, isTyping: v.isTyping })),
        typingAgents,
      },
    });
  });

  apiRouter.put('/conversations/:id/tags', async (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'conversation.reply');
    const conv = db.conversations.get(req.params.id);
    if (!conv || conv.organizationId !== currentActor.organizationId) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Conversation not found' } });
    }

    const { tags } = req.body || {};
    if (!Array.isArray(tags)) {
      return res.status(400).json({ success: false, error: { code: 'INVALID_INPUT', message: 'Tags must be an array' } });
    }

    (conv as any).tags = tags.map(String);
    conv.updatedAt = new Date().toISOString();
    db.conversations.set(conv.id, conv);
    db.schedulePersist();

    res.json({ success: true, data: conv });
  });
}
