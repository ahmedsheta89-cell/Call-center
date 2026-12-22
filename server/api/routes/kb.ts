/**
 * @file server/api/routes/kb.ts
 * Knowledge Base (RAG Ground Truth), Arabic Normalized Search & Summarization Routes
 */

import { Router, Request, Response } from 'express';
import { db } from '../../db/store.ts';
import { assertPermission } from '../../core/rbac.ts';
import { currentActor } from '../../core/identity.ts';
import { AuditLogger } from '../../core/audit.ts';

function normalizeArabicText(str: string): string {
  return str
    .replace(/[\u064B-\u065F\u0670]/g, '') // Remove diacritics
    .replace(/[إأآا]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase();
}

export function registerKbRoutes(apiRouter: Router): void {
  apiRouter.get('/kb/articles', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'conversation.read');
    const search = ((req.query.search as string) || '').toLowerCase();
    const category = req.query.category as string;
    let docs = Array.from(db.knowledgeDocuments.values()).filter(
      (d) => d.organizationId === currentActor.organizationId
    );

    if (category && category !== 'all') {
      docs = docs.filter((d) => d.category === category);
    }
    if (search) {
      docs = docs.filter(
        (d) =>
          d.title.toLowerCase().includes(search) ||
          d.content.toLowerCase().includes(search) ||
          d.tags.some((t) => t.toLowerCase().includes(search))
      );
    }

    res.json({ success: true, data: docs, total: docs.length });
  });

  apiRouter.post('/kb/articles', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'settings.manage');
    const { title, category, content, tags } = req.body;
    if (!title || !content) {
      res.status(400).json({ success: false, error: { code: 'INVALID_INPUT', message: 'Title and content required' } });
      return;
    }

    const id = `kb-${Date.now().toString(36)}`;
    // Automated semantic chunking
    const paragraphs = content.split('\n\n').filter((p: string) => p.trim().length > 0);
    const chunks = paragraphs.map((p: string, idx: number) => ({
      id: `chunk-${id}-${idx + 1}`,
      content: p.trim(),
      embeddingKeyword: p.slice(0, 40),
    }));

    const newDoc = {
      id,
      organizationId: currentActor.organizationId,
      title,
      category: category || 'عام',
      tags: Array.isArray(tags) ? tags : ['سياسات'],
      version: 1,
      status: 'published' as const,
      content,
      chunks: chunks.length > 0 ? chunks : [{ id: `chunk-${id}-1`, content, embeddingKeyword: title }],
      citationsCount: 0,
      publishedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    db.knowledgeDocuments.set(id, newDoc);

    AuditLogger.log({
      organizationId: currentActor.organizationId,
      actorId: currentActor.userId,
      actorType: 'user',
      action: 'kb.article_create',
      entityType: 'knowledge_document',
      entityId: id,
      afterState: { title, category },
    });

    res.json({ success: true, data: newDoc });
  });

  apiRouter.put('/kb/articles/:id', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'settings.manage');
    const doc = db.knowledgeDocuments.get(req.params.id);
    if (!doc || doc.organizationId !== currentActor.organizationId) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Article not found' } });
      return;
    }

    const { title, category, content, tags, status } = req.body;
    if (title) doc.title = title;
    if (category) doc.category = category;
    if (tags) doc.tags = tags;
    if (status) doc.status = status;
    if (content) {
      doc.content = content;
      const paragraphs = content.split('\n\n').filter((p: string) => p.trim().length > 0);
      doc.chunks = paragraphs.map((p: string, idx: number) => ({
        id: `chunk-${doc.id}-${idx + 1}`,
        content: p.trim(),
        embeddingKeyword: p.slice(0, 40),
      }));
    }
    doc.version += 1;
    doc.updatedAt = new Date().toISOString();

    AuditLogger.log({
      organizationId: currentActor.organizationId,
      actorId: currentActor.userId,
      actorType: 'user',
      action: 'kb.article_update',
      entityType: 'knowledge_document',
      entityId: doc.id,
      afterState: { title: doc.title, version: doc.version },
    });

    res.json({ success: true, data: doc });
  });

  apiRouter.delete('/kb/articles/:id', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'settings.manage');
    const doc = db.knowledgeDocuments.get(req.params.id);
    if (!doc || doc.organizationId !== currentActor.organizationId) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Article not found' } });
      return;
    }

    db.knowledgeDocuments.delete(req.params.id);
    AuditLogger.log({
      organizationId: currentActor.organizationId,
      actorId: currentActor.userId,
      actorType: 'user',
      action: 'kb.article_delete',
      entityType: 'knowledge_document',
      entityId: req.params.id,
    });

    res.json({ success: true, message: 'Article deleted successfully' });
  });

  apiRouter.post('/kb/test-rag', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'conversation.read');
    const { query } = req.body;
    if (!query || typeof query !== 'string') {
      res.status(400).json({ success: false, error: { code: 'INVALID_INPUT', message: 'Query is required' } });
      return;
    }

    const queryLower = query.toLowerCase();
    const matchedChunks: Array<{
      documentTitle: string;
      citationSource: string;
      chunkContent: string;
      similarity: number;
    }> = [];

    for (const doc of db.knowledgeDocuments.values()) {
      if (doc.organizationId !== currentActor.organizationId) continue;
      for (const chunk of doc.chunks) {
        let score = 0;
        const contentLower = chunk.content.toLowerCase();
        const titleLower = doc.title.toLowerCase();

        const words = queryLower.split(/\s+/).filter((w) => w.length > 2);
        for (const w of words) {
          if (contentLower.includes(w)) score += 0.25;
          if (titleLower.includes(w)) score += 0.35;
        }

        if (score > 0) {
          matchedChunks.push({
            documentTitle: doc.title,
            citationSource: `[المصدر: ${doc.title} - بند ${chunk.id}]`,
            chunkContent: chunk.content,
            similarity: Math.min(0.98, Number((0.55 + score * 0.2).toFixed(2))),
          });
        }
      }
    }

    matchedChunks.sort((a, b) => b.similarity - a.similarity);
    const topMatches = matchedChunks.slice(0, 3);

    const responseText =
      topMatches.length > 0
        ? `بناءً على وثائق وقواعد العمل الرسمية المعتمدة: ${topMatches[0].chunkContent} ${topMatches[0].citationSource}`
        : 'لم يتم العثور على وثيقة مطابقة بدقة كافية في قاعدة المعرفة المعتمدة (Anti-Hallucination Safe).';

    res.json({
      success: true,
      data: {
        query,
        answer: responseText,
        suggestedAnswer: responseText,
        confidence: topMatches.length > 0 ? topMatches[0].similarity : 0.2,
        citations: topMatches.map((m) => m.citationSource),
        matchedChunks: topMatches,
      },
    });
  });

  apiRouter.post('/kb/articles/search', (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'conversation.read');
    const { query, category } = req.body || {};
    if (!query || typeof query !== 'string') {
      return res.status(400).json({ success: false, error: { code: 'INVALID_INPUT', message: 'Query is required' } });
    }

    const normQuery = normalizeArabicText(query);
    const queryTokens = normQuery.split(/\s+/).filter((t) => t.length > 1);
    const docs = Array.from(db.knowledgeDocuments.values()).filter(
      (d) => d.organizationId === currentActor.organizationId && (!category || d.category === category)
    );

    const scoredDocs = docs
      .map((doc) => {
        let score = 0;
        const normTitle = normalizeArabicText(doc.title);
        const normContent = normalizeArabicText(doc.content);
        const normTags = doc.tags.map(normalizeArabicText);

        for (const token of queryTokens) {
          if (normTitle.includes(token)) score += 40;
          if (normTags.some((t) => t.includes(token))) score += 30;
          if (normContent.includes(token)) score += 15;
        }

        // Find best snippet
        let snippet = doc.content.slice(0, 160) + '...';
        const firstTokenIdx = normContent.indexOf(queryTokens[0] || '');
        if (firstTokenIdx >= 0) {
          const start = Math.max(0, firstTokenIdx - 40);
          const end = Math.min(doc.content.length, firstTokenIdx + 120);
          snippet = (start > 0 ? '...' : '') + doc.content.slice(start, end) + (end < doc.content.length ? '...' : '');
        }

        return {
          id: doc.id,
          title: doc.title,
          category: doc.category,
          tags: doc.tags,
          snippet,
          score: Math.min(100, score),
          confidence: Number((Math.min(0.99, 0.4 + score * 0.01)).toFixed(2)),
          citation: `[المصدر: ${doc.title} - تصنيف ${doc.category}]`,
          updatedAt: doc.updatedAt,
        };
      })
      .filter((d) => d.score > 0)
      .sort((a, b) => b.score - a.score);

    res.json({
      success: true,
      data: {
        query,
        resultsCount: scoredDocs.length,
        articles: scoredDocs,
      },
    });
  });

  apiRouter.post('/ai/summarize', async (req: Request, res: Response) => {
    assertPermission(currentActor.role, [], 'ai.suggest');
    const { conversationId, messages } = req.body || {};

    let textToSummarize = '';
    let sentiment: 'positive' | 'neutral' | 'negative' = 'neutral';
    let convSubject = 'استفسار عميل';

    if (conversationId) {
      const conv = db.conversations.get(conversationId);
      if (!conv || conv.organizationId !== currentActor.organizationId) {
        return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Conversation not found' } });
      }
      convSubject = conv.subject || 'محادثة عميل';
      sentiment = conv.sentiment;
      const msgs = db.getMessages(currentActor.organizationId, conv.id);
      textToSummarize = msgs.map((m) => `${m.sender.name || m.sender.type}: ${m.body}`).join('\n');
    } else if (Array.isArray(messages)) {
      textToSummarize = messages.map((m: any) => `${m.sender?.name || m.sender?.type || 'طرف'}: ${m.body || m.text || ''}`).join('\n');
    }

    // Local structured deterministic summarizer (0 paid API dependency, 100% Zero-Cost safe)
    const lines = textToSummarize.split('\n').filter(Boolean);
    const summaryPoints = lines.length > 0 ? lines.slice(-4) : ['لا توجد رسائل كافية للتلخيص'];

    const structuredSummary = {
      conversationSubject: convSubject,
      overallSentiment: sentiment,
      customerIntent: convSubject,
      summaryText: `ملخص التفاعل: العميل تواصل بشأن "${convSubject}". تم تقديم الدعم المطلوب ومتابعة حالة التذكرة.`,
      keyPoints: summaryPoints,
      actionItems: [
        'التأكد من التزام موعد الـ SLA المحدد للعميل',
        'إرسال استبيان قياس رضا العميل CSAT بعد انتهاء المعالجة',
      ],
      status: 'completed',
      generatedAt: new Date().toISOString(),
    };

    res.json({ success: true, data: structuredSummary });
  });
}
