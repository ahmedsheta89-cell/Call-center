/**
 * @file server/api/routes/calls.ts
 * Voice & Telephony Engine Routes (Dial, Signed Provider Confirm Callback, Simulate Answer, End, Control)
 */

import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import { db } from '../../db/store.ts';
import { AuditLogger } from '../../core/audit.ts';
import { assertPermission } from '../../core/rbac.ts';
import { currentActor } from '../../core/identity.ts';
import { EventBus } from '../../core/events.ts';
import { IntegrationRegistry } from '../../modules/integrations/registry.ts';
import {
  reserveDurableIdempotencyKeys,
  transitionDurableIdempotencyState,
  commitDurableIdempotencyKeys,
  releaseDurableIdempotencyKeys,
} from '../../core/durableIdempotency.ts';

export function safeEqualStrings(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function registerCallRoutes(apiRouter: Router): void {
  apiRouter.get('/calls', (_req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'call.read');
    const calls = db.getCalls(currentActor.organizationId).map((c) => {
      const cust = c.customerId ? db.customers.get(c.customerId) : undefined;
      return {
        ...c,
        customerName: cust?.name || 'مكالمة واردة غير معرفة',
        customerTier: cust?.customerTier || 'standard',
      };
    });
    res.json({ success: true, data: calls });
  });

  apiRouter.post('/calls/dial', async (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'call.make');
    const { phoneNumber, customerName, customerId, simulate } = req.body || {};
    const targetNumber = phoneNumber || '01018108979';
    const orgId = currentActor.organizationId;
    const voiceConfig = db.getChannelConfig(orgId, 'chan-voice');
    const sipAdapter = IntegrationRegistry.resolveTelephonyAdapterForTenant(voiceConfig, simulate === true);
    const adapterState = sipAdapter.getState();

    if (adapterState === 'DISABLED') {
      await AuditLogger.log({
        organizationId: orgId,
        actorId: currentActor.userId,
        actorType: 'agent',
        action: 'call.dial_rejected_disabled',
        entityType: 'call',
        entityId: 'chan-voice',
        afterState: { adapterState, phoneNumber: targetNumber },
      });
      res.status(409).json({
        success: false,
        error: {
          code: 'ADAPTER_DISABLED',
          message: 'بوابة الاتصال الصوتي SIP غير مهيأة (DISABLED). يرجى تهيئة بيانات السنترال أو تفعيل المحاكاة المحلية صراحة.',
        },
      });
      return;
    }

    if (adapterState !== 'SIMULATED') {
      await AuditLogger.log({
        organizationId: orgId,
        actorId: currentActor.userId,
        actorType: 'agent',
        action: 'call.dial_rejected_not_implemented',
        entityType: 'call',
        entityId: 'chan-voice',
        afterState: { adapterState, phoneNumber: targetNumber },
      });
      res.status(501).json({
        success: false,
        adapterState,
        error: {
          code: 'LIVE_SIP_INVITE_NOT_IMPLEMENTED',
          message:
            'إجراء المكالمات الصوتية الحية عبر SIP INVITE/SDP/RTP غير مفعّل بعد بدون بوابة وسائط PBX حية (NOT_IMPLEMENTED). استخدم المحاكاة المحلية (simulate=true) للتجربة الآمنة.',
        },
      });
      return;
    }

    const session = await sipAdapter.initiateOutboundCall({
      organizationId: orgId,
      from: voiceConfig?.defaultCallerId || '+20220000000',
      to: targetNumber,
      agentId: currentActor.userId,
    });

    if (customerName) {
      session.customerName = customerName;
    }
    if (customerId) {
      session.customerId = customerId;
    }
    db.calls.set(session.id, session);
    db.schedulePersist();
    EventBus.publish('call:event', { action: 'dial', call: session, adapterState });

    await AuditLogger.log({
      organizationId: orgId,
      actorId: currentActor.userId,
      actorType: 'agent',
      action: 'call.outbound_dial',
      entityType: 'call',
      entityId: session.id,
      afterState: {
        phoneNumber: targetNumber,
        customerName: session.customerName,
        status: session.status,
        disposition: session.disposition,
        adapterState,
      },
    });

    res.json({
      success: true,
      data: session,
      adapterState,
      message:
        adapterState === 'SIMULATED'
          ? `تم بدء طلب مكالمة محاكاة للرقم ${targetNumber} (بانتظار تأكيد الجلسة)`
          : `تم إرسال طلب الاتصال عبر SIP للرقم ${targetNumber} (بانتظار تأكيد المزود)`,
    });
  });

  // User-initiated /calls/:id/confirm is strictly forbidden — call connection requires a cryptographically signed provider callback
  apiRouter.post('/calls/:id/confirm', async (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'call.make');
    const orgId = currentActor.organizationId;
    const call = db.calls.get(req.params.id);
    if (!call || call.organizationId !== orgId) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Call not found' } });
      return;
    }

    await AuditLogger.log({
      organizationId: orgId,
      actorId: currentActor.userId,
      actorType: 'user',
      action: 'call.forged_confirm_rejected',
      entityType: 'call',
      entityId: call.id,
      afterState: { reason: 'PROVIDER_CONFIRMATION_REQUIRED' },
    });

    res.status(403).json({
      success: false,
      error: {
        code: 'PROVIDER_CONFIRMATION_REQUIRED',
        message: 'Forbidden: Call connection cannot be confirmed by a user session; a cryptographically signed provider callback (/api/v1/webhooks/sip/call-confirm) is required.',
      },
    });
  });

  // Explicit Simulation-only answer transition (never marks a call as provider_confirmed)
  apiRouter.post('/calls/:id/simulate-answer', async (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'call.make');
    const orgId = currentActor.organizationId;
    const call = db.calls.get(req.params.id);
    if (!call || call.organizationId !== orgId) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Call not found' } });
      return;
    }
    if (!String(call.disposition || '').startsWith('simulated')) {
      res.status(403).json({
        success: false,
        error: {
          code: 'SIMULATED_CALL_REQUIRED',
          message: 'Only explicitly simulated calls may use /simulate-answer.',
        },
      });
      return;
    }
    if (call.status !== 'ringing') {
      res.status(409).json({
        success: false,
        error: {
          code: 'INVALID_CALL_STATE_TRANSITION',
          message: `Cannot answer simulated call from status '${call.status}'.`,
        },
      });
      return;
    }

    const sipAdapter = IntegrationRegistry.resolveTelephonyAdapterForTenant(db.getChannelConfig(orgId, 'chan-voice'), true);
    const confirmedCall = sipAdapter.confirmCallConnected
      ? await sipAdapter.confirmCallConnected(call.id, `sim-ack-${Date.now()}`)
      : call;

    EventBus.publish('call:event', { action: 'simulate_answer', call: confirmedCall });
    await AuditLogger.log({
      organizationId: orgId,
      actorId: currentActor.userId,
      actorType: 'user',
      action: 'call.simulated_answer',
      entityType: 'call',
      entityId: confirmedCall.id,
      afterState: { status: confirmedCall.status, disposition: confirmedCall.disposition },
    });

    res.json({ success: true, data: confirmedCall });
  });

  // Provider-Originated Cryptographically Authenticated SIP Call Confirmation Callback
  apiRouter.post(
    ['/webhooks/sip/call-confirm', '/integrations/voice/call-confirm', '/integrations/sip/call-confirm'],
    async (req: Request, res: Response) => {
      const rawBodyBuf: Buffer | string | undefined = (req as any).rawBody;
      if (!rawBodyBuf || (typeof rawBodyBuf === 'string' ? rawBodyBuf.length === 0 : rawBodyBuf.byteLength === 0)) {
        res.status(400).json({
          success: false,
          error: { code: 'MALFORMED_RAW_BODY', message: 'Provider callback must include a non-empty raw JSON body.' },
        });
        return;
      }

      let payload: any;
      try {
        const rawStr = typeof rawBodyBuf === 'string' ? rawBodyBuf : rawBodyBuf.toString('utf-8');
        payload = JSON.parse(rawStr);
      } catch {
        res.status(400).json({
          success: false,
          error: { code: 'MALFORMED_WEBHOOK_PAYLOAD', message: 'Malformed JSON in SIP confirmation callback.' },
        });
        return;
      }

      const callId = typeof payload?.callId === 'string' ? payload.callId.trim() : '';
      const providerSessionId = typeof payload?.providerSessionId === 'string' ? payload.providerSessionId.trim() : '';
      if (!callId || !providerSessionId || providerSessionId.length < 4) {
        res.status(400).json({
          success: false,
          error: { code: 'INVALID_PROVIDER_PAYLOAD', message: 'Valid callId and providerSessionId are required.' },
        });
        return;
      }

      const call = db.calls.get(callId);
      if (!call) {
        res.status(404).json({ success: false, error: { code: 'CALL_NOT_FOUND', message: 'Call session not found.' } });
        return;
      }

      const orgId = call.organizationId;
      if ('organizationId' in payload && payload.organizationId !== orgId) {
        res.status(403).json({
          success: false,
          error: { code: 'TENANT_SPOOFING_REJECTED', message: 'organizationId does not match call tenant.' },
        });
        return;
      }

      if (String(call.disposition || '').startsWith('simulated')) {
        res.status(409).json({
          success: false,
          error: {
            code: 'SIMULATED_CALL_CANNOT_BE_PROVIDER_CONFIRMED',
            message: 'Simulated calls cannot be promoted to provider_confirmed.',
          },
        });
        return;
      }

      const voiceConfig = db.getChannelConfig(orgId, 'chan-voice') || db.getChannelConfig(orgId, 'chan-sip');
      const webhookSecret = typeof voiceConfig?.webhookSecret === 'string' ? voiceConfig.webhookSecret : '';
      if (!webhookSecret) {
        res.status(403).json({
          success: false,
          error: {
            code: 'PROVIDER_WEBHOOK_SECRET_UNCONFIGURED',
            message: 'SIP webhookSecret is not configured for this tenant.',
          },
        });
        return;
      }

      const sigHeader = String(req.headers['x-sip-signature'] || req.headers['x-webhook-signature'] || '');
      const expectedHex = crypto.createHmac('sha256', webhookSecret).update(rawBodyBuf).digest('hex');
      const expectedSig = `sha256=${expectedHex}`;
      if (!safeEqualStrings(sigHeader, expectedSig)) {
        await AuditLogger.log({
          organizationId: orgId,
          actorId: 'sip-provider-webhook',
          actorType: 'system',
          action: 'call.provider_confirm_signature_rejected',
          entityType: 'call',
          entityId: call.id,
          afterState: { callId: call.id },
        });
        res.status(401).json({
          success: false,
          error: { code: 'INVALID_PROVIDER_SIGNATURE', message: 'Invalid or missing SIP provider HMAC-SHA256 signature.' },
        });
        return;
      }

      if (!call.providerTransactionId || call.disposition !== 'awaiting_provider_confirmation') {
        res.status(409).json({
          success: false,
          error: {
            code: 'NO_PENDING_PROVIDER_TRANSACTION',
            message: 'Call does not have an active persisted pending SIP provider transaction.',
          },
        });
        return;
      }

      if (call.status !== 'ringing') {
        res.status(409).json({
          success: false,
          error: {
            code: 'INVALID_CALL_STATE_TRANSITION',
            message: `Call '${call.id}' is in status '${call.status}' and cannot transition to in_progress.`,
          },
        });
        return;
      }

      const rawDigest = crypto.createHash('sha256').update(rawBodyBuf).digest('hex');
      const eventId = typeof payload?.eventId === 'string' ? payload.eventId.trim() : '';
      const accountId = String(voiceConfig?.sipUsername || 'default');
      const replayKeys = [
        `sip_confirm:${orgId}:${accountId}:sha256:${rawDigest}`,
        `sip_confirm:${orgId}:${accountId}:call:${call.id}:${providerSessionId}`,
      ];
      if (eventId) replayKeys.push(`sip_confirm:${orgId}:${accountId}:evt:${eventId}`);

      const sipTxId = crypto.randomUUID();
      const reserve = reserveDurableIdempotencyKeys(replayKeys, { kind: 'sip_confirm', txId: sipTxId });
      if (!reserve.ok) {
        if (reserve.reason === 'STORAGE_UNTRUSTED') {
          res.status(503).json({
            success: false,
            error: { code: 'IDEMPOTENCY_STORAGE_UNTRUSTED', message: reserve.message },
          });
          return;
        }
        res.status(409).json({
          success: false,
          error: { code: 'REPLAYED_PROVIDER_CALLBACK', message: 'Replayed SIP provider confirmation rejected.' },
        });
        return;
      }

      const prevStatus = call.status;
      const prevDisposition = call.disposition;
      const prevTranscript = call.transcript;
      const prevProviderSessionId = call.providerSessionId;
      let sipDbPersisted = false;

      try {
        transitionDurableIdempotencyState(replayKeys, 'PROCESSING');
        const sipAdapter = IntegrationRegistry.resolveTelephonyAdapterForTenant(voiceConfig, false);
        if (sipAdapter.getState() === 'DISABLED') {
          releaseDurableIdempotencyKeys(replayKeys);
          res.status(409).json({
            success: false,
            error: { code: 'ADAPTER_DISABLED', message: 'SIP Telephony adapter is DISABLED.' },
          });
          return;
        }

        const confirmedCall = sipAdapter.confirmCallConnected
          ? await sipAdapter.confirmCallConnected(call.id, providerSessionId)
          : call;

        db.recordCommittedWebhookTx(sipTxId);
        const persisted = db.saveToDisk();
        if (!persisted) {
          throw new Error('Failed to persist confirmed call state to disk.');
        }
        sipDbPersisted = true;
        commitDurableIdempotencyKeys(replayKeys, { metadata: { callId: call.id, providerSessionId } });

        EventBus.publish('call:event', { action: 'confirm', call: confirmedCall });
        await AuditLogger.log({
          organizationId: orgId,
          actorId: 'sip-provider-webhook',
          actorType: 'system',
          action: 'call.provider_confirmed',
          entityType: 'call',
          entityId: confirmedCall.id,
          afterState: {
            status: confirmedCall.status,
            disposition: confirmedCall.disposition,
            providerSessionId,
          },
        });

        res.json({ success: true, data: confirmedCall });
      } catch (err: any) {
        if (!sipDbPersisted) {
          db.removeCommittedWebhookTx(sipTxId);
          call.status = prevStatus;
          call.disposition = prevDisposition;
          call.transcript = prevTranscript;
          call.providerSessionId = prevProviderSessionId;
          db.calls.set(call.id, call);
          releaseDurableIdempotencyKeys(replayKeys);
        }
        res.status(503).json({
          success: false,
          error: { code: 'PERSISTENCE_FAILED', message: err?.message || 'Failed to persist confirmation.' },
        });
      }
    }
  );

  apiRouter.post('/calls/:id/end', async (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'call.make');
    const orgId = currentActor.organizationId;
    const call = db.calls.get(req.params.id);
    if (!call || call.organizationId !== orgId) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Call not found' } });
      return;
    }

    const sipAdapter = IntegrationRegistry.resolveTelephonyAdapterForTenant(db.getChannelConfig(orgId, 'chan-voice'), true);
    const endedCall = await sipAdapter.terminateCall(call.id, req.body?.disposition || 'completed_normal');

    EventBus.publish('call:event', { action: 'end', call: endedCall });

    await AuditLogger.log({
      organizationId: orgId,
      actorId: currentActor.userId,
      actorType: 'user',
      action: 'call.hangup',
      entityType: 'call',
      entityId: endedCall.id,
      afterState: { status: endedCall.status, disposition: endedCall.disposition },
    });

    res.json({ success: true, data: endedCall });
  });

  apiRouter.post('/calls/:id/control', async (req: Request, res: Response) => {
    const { action, supervisorMode } = req.body || {}; // 'hold' | 'unhold' | 'mute' | 'unmute' | 'hangup' | 'whisper' | 'barge'
    const allowedActions = ['hold', 'unhold', 'mute', 'unmute', 'hangup', 'whisper', 'barge'];
    if (!action || typeof action !== 'string' || !allowedActions.includes(action)) {
      res.status(400).json({ success: false, error: { code: 'INVALID_INPUT', message: 'Valid call control action is required' } });
      return;
    }

    if (action === 'whisper' || action === 'barge') {
      assertPermission(currentActor.role, [], 'call.whisper_barge');
    } else {
      assertPermission(currentActor.role, [], 'call.make');
    }

    const orgId = currentActor.organizationId;
    const call = db.calls.get(req.params.id);
    if (!call || call.organizationId !== orgId) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Call not found' } });
      return;
    }

    const sipAdapter = IntegrationRegistry.resolveTelephonyAdapterForTenant(db.getChannelConfig(orgId, 'chan-voice'), true);
    try {
      if (action === 'hold') await sipAdapter.toggleHold(call.id, true);
      else if (action === 'unhold') await sipAdapter.toggleHold(call.id, false);
      else if (action === 'mute') await sipAdapter.toggleMute(call.id, true);
      else if (action === 'unmute') await sipAdapter.toggleMute(call.id, false);
      else if (action === 'whisper' || action === 'barge') {
        await sipAdapter.bargeOrWhisperCall(call.id, currentActor.userId, action);
      } else if (action === 'hangup') {
        await sipAdapter.terminateCall(call.id, 'completed_by_operator');
      }
    } catch (err: any) {
      if (String(err?.message || '').includes('INVALID_CALL_STATE_TRANSITION')) {
        res.status(409).json({
          success: false,
          error: { code: 'INVALID_CALL_STATE_TRANSITION', message: err.message },
        });
        return;
      }
      throw err;
    }

    const updatedCall = db.calls.get(call.id) || call;
    EventBus.publish('call:event', { action, call: updatedCall });

    await AuditLogger.log({
      organizationId: orgId,
      actorId: currentActor.userId,
      actorType: 'user',
      action: `call.${action}`,
      entityType: 'call',
      entityId: updatedCall.id,
      afterState: { status: updatedCall.status, supervisorMode },
    });

    res.json({ success: true, data: updatedCall });
  });
}
