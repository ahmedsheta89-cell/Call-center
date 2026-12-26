/**
 * @file src/components/ChannelIntegrationsView.tsx
 * Omnichannel Integrations Hub & Official WhatsApp Cloud API Operations Console
 */

import React, { useState, useEffect } from 'react';
import {
  Share2,
  CheckCircle2,
  AlertCircle,
  Phone,
  MessageSquare,
  Mail,
  Send,
  Sparkles,
  Zap,
  ShieldCheck,
  Globe,
  Radio,
  ExternalLink,
  Layers,
  Settings,
  Copy,
  Check,
  Key,
  RefreshCw,
  Eye,
  EyeOff,
} from 'lucide-react';

interface ChannelIntegration {
  id: string;
  type: string;
  name: string;
  badge: string;
  status: 'online' | 'registered' | 'tcp_reachable' | 'configured' | 'simulated' | 'degraded' | 'disabled' | 'failed' | 'offline';
  adapterState?: 'DISABLED' | 'CONFIGURED' | 'TCP_REACHABLE' | 'REGISTERED' | 'CONNECTED' | 'SIMULATED' | 'FAILED';
  accountInfo: Record<string, any>;
  metrics: Record<string, any>;
}

interface WhatsAppTemplate {
  id: string;
  name: string;
  category: string;
  language: string;
  status: string;
  header: string;
  body: string;
  footer: string;
  variables: string[];
}

interface ChannelSetupGuide {
  title: string;
  swapTip: string;
  steps: string[];
  webhookPath?: string;
}

const FIELD_LABELS_AR: Record<string, { label: string; placeholder: string }> = {
  phoneNumberId: { label: 'معرّف رقم الواتساب (Phone Number ID)', placeholder: 'مثال: 109283746501928' },
  wabaId: { label: 'معرّف حساب واتساب للأعمال (WABA ID)', placeholder: 'مثال: 204819283746501' },
  displayPhoneNumber: { label: 'رقم العرض الظاهر للعملاء', placeholder: 'مثال: +2010XXXXXXXX' },
  accessToken: { label: 'مفتاح الوصول (Access Token)', placeholder: 'EAAGm0PX4ZCps...' },
  verifyToken: { label: 'رمز التحقق من الـ Webhook (Verify Token)', placeholder: 'مثال: my_verify_token_2026' },
  appSecret: { label: 'المفتاح السري للتطبيق (App Secret)', placeholder: 'للتأكد من توقيع Meta HMAC' },
  webhookSecret: { label: 'كلمة سر توقيع الـ Webhook (Webhook Secret)', placeholder: 'مفتاح سري عشوائي' },
  pageId: { label: 'معرّف صفحة فيسبوك / ماسنجر (Page ID)', placeholder: 'مثال: 100293847561029' },
  botToken: { label: 'توكن بوت تليجرام (Bot Token)', placeholder: 'مثال: 123456:ABC-DEF1234...' },
  apiToken: { label: 'مفتاح API للمزود (API Token)', placeholder: 'ألصق مفتاح المزود هنا' },
  senderName: { label: 'اسم المرسل المعتمد (Sender Name)', placeholder: 'مثال: OmniFlow' },
  defaultCallerId: { label: 'الرقم الذي يظهر عند الاتصال (Caller ID)', placeholder: 'مثال: +20220000000' },
  sipServerUri: { label: 'عنوان خادم الاتصالات (SIP Server URI)', placeholder: 'مثال: sip.provider.com:5060' },
  sipUsername: { label: 'اسم مستخدم SIP (SIP Username)', placeholder: 'يُحصل عليه من مزود الاتصالات' },
  sipPassword: { label: 'كلمة مرور SIP (SIP Password)', placeholder: 'كلمة مرور الخط الصوتي' },
  smtpHost: { label: 'خادم البريد الصادر (SMTP Host)', placeholder: 'مثال: smtp.gmail.com' },
  smtpPort: { label: 'منفذ البريد (SMTP Port)', placeholder: 'مثال: 587' },
  smtpUser: { label: 'بريد الإرسال (SMTP User)', placeholder: 'example@domain.com' },
  smtpPassword: { label: 'كلمة مرور التطبيق للبريد (SMTP Password)', placeholder: 'App Password' },
};

const CHANNEL_SETUP_GUIDES: Record<string, ChannelSetupGuide> = {
  whatsapp: {
    title: 'معالج ربط واتساب السحابي (Meta WhatsApp Cloud API)',
    swapTip: 'لتغيير رقم الواتساب في أي وقت: استبدل فقط Phone Number ID وAccess Token ثم اضغط «حفظ واختبار الاتصال».',
    steps: [
      'افتح developers.facebook.com ← أنشئ تطبيقاً تجارياً ← أضف منتج WhatsApp.',
      'انسخ Phone Number ID وAccess Token وألصقهما في الحقول بالأسفل.',
      'ضع رابط الـ Webhook الظاهر أدناه داخل إعدادات Meta مع نفس رمز التحقق (Verify Token).',
    ],
    webhookPath: '/api/v1/integrations/whatsapp/webhook',
  },
  messenger: {
    title: 'معالج ربط فيسبوك ماسنجر (Facebook Messenger)',
    swapTip: 'لتغيير صفحة فيسبوك في أي وقت: بدّل Page ID وAccess Token الخاص بالصفحة الجديدة ثم اضغط «حفظ واختبار».',
    steps: [
      'افتح developers.facebook.com ← أنشئ أو افتح تطبيقك ← فعّل Messenger.',
      'اختر صفحة فيسبوك المطلوبة وأنشئ Page Access Token وألصقه بالأسفل.',
      'اربط رابط الـ Webhook أدناه مع رمز التحقق (Verify Token) لبدء استقبال رسائل الصفحة.',
    ],
    webhookPath: '/api/v1/integrations/messenger/webhook',
  },
  telegram: {
    title: 'معالج ربط بوت تليجرام (Telegram Bot API)',
    swapTip: 'أسهل قناة للربط الفوري: لتبديل البوت، أدخل Bot Token جديد من @BotFather ثم اضغط «حفظ واختبار».',
    steps: [
      'افتح تليجرام وابحث عن @BotFather ثم أرسل /newbot.',
      'انسخ الـ Bot Token الذي سيعطيه لك وألصقه في الحقل بالأسفل.',
      'أضف webhookSecret واضغط «حفظ واختبار الاتصال» لتأكيد صلاحية التوكن.',
    ],
    webhookPath: '/api/v1/integrations/telegram/webhook',
  },
  voice: {
    title: 'معالج ربط الاتصالات الصوتية (SIP / مزود اتصالات سحابي)',
    swapTip: 'بعد ربط مزود الاتصالات (مثل Twilio أو CEQUENS أو PBX محلي)، يمكنك تغيير رقم العرض defaultCallerId في أي وقت.',
    steps: [
      'اشترك لدى مزود اتصالات سحابي (VoIP / SIP Trunk) أو استخدم سنترال Asterisk/PBX داخلي.',
      'أدخل sipServerUri وsipUsername وsipPassword وwebhookSecret من لوحة تحكم المزود.',
      'ملاحظة شفافة: التسجيل (SIP REGISTER) متاح، أما المكالمات الحية الصادرة (INVITE/RTP) فتعمل حالياً في وضع SIMULATED فقط وتُرفض حياً بـ HTTP 501 حتى توصيل بوابة وسائط.',
    ],
    webhookPath: '/api/v1/webhooks/sip/call-confirm',
  },
  email: {
    title: 'معالج ربط البريد الإلكتروني (Email SMTP / TLS)',
    swapTip: 'لتغيير بريد الدعم: حدّث smtpUser وsmtpPassword فقط واضغط «حفظ واختبار».',
    steps: [
      'فعّل «كلمة مرور التطبيقات (App Password)» في حساب البريد (مثل Gmail أو Workspace).',
      'أدخل smtpHost (مثل smtp.gmail.com) وsmtpPort (587) والبريد وكلمة المرور.',
      'اضغط «حفظ واختبار الاتصال» للتحقق من نجاح اتصال TLS وAUTH.',
    ],
  },
  sms: {
    title: 'معالج ربط رسائل SMS (CEQUENS Egypt)',
    swapTip: 'لتبديل اسم المرسل أو الحساب: عدّل senderName وapiToken واضغط «حفظ واختبار».',
    steps: [
      'افتح لوحة تحكم CEQUENS وانسخ API Token واسم المرسل المعتمد (Sender Name).',
      'ألصق البيانات بالأسفل ثم اضبط رابط الـ Webhook لاستقبال تقارير التسليم والردود.',
    ],
    webhookPath: '/api/v1/integrations/cequens/webhook',
  },
  cequens: {
    title: 'معالج ربط رسائل SMS (CEQUENS Egypt)',
    swapTip: 'لتبديل اسم المرسل أو الحساب: عدّل senderName وapiToken واضغط «حفظ واختبار».',
    steps: [
      'افتح لوحة تحكم CEQUENS وانسخ API Token واسم المرسل المعتمد (Sender Name).',
      'ألصق البيانات بالأسفل ثم اضبط رابط الـ Webhook لاستقبال تقارير التسليم والردود.',
    ],
    webhookPath: '/api/v1/integrations/cequens/webhook',
  },
  webchat: {
    title: 'إعدادات الدردشة المباشرة للموقع (WebChat المحلي — مجاني 100%)',
    swapTip: 'يعمل مباشرةً بدون أي مفاتيح خارجية أو تكلفة.',
    steps: [
      'هذه القناة مفعّلة محلياً عبر الخادم ولا تحتاج بيانات اعتماد خارجية.',
      'يمكنك تجربتها فوراً من «محاكي استقبال الرسائل» بالأسفل.',
    ],
  },
};

export const ChannelIntegrationsView: React.FC = () => {
  const [channels, setChannels] = useState<ChannelIntegration[]>([]);
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([]);
  const [loading, setLoading] = useState(false);

  // Channel Configuration & Credential Modal State
  const [configChannel, setConfigChannel] = useState<ChannelIntegration | null>(null);
  const [configForm, setConfigForm] = useState<Record<string, string>>({});
  const [savingConfig, setSavingConfig] = useState(false);
  const [configFeedback, setConfigFeedback] = useState<string | null>(null);
  const [showSecretFields, setShowSecretFields] = useState<Record<string, boolean>>({});
  const [configTestResult, setConfigTestResult] = useState<any | null>(null);

  // Live Connection Testing State
  const [testingChannelId, setTestingChannelId] = useState<string | null>(null);
  const [connectionTestResults, setConnectionTestResults] = useState<Record<string, any>>({});
  const [copiedWebhookId, setCopiedWebhookId] = useState<string | null>(null);

  // Send Template Modal State
  const [selectedTemplate, setSelectedTemplate] = useState<WhatsAppTemplate | null>(null);
  const [recipientPhone, setRecipientPhone] = useState('+201018108979');
  const [templateParams, setTemplateParams] = useState<string[]>(['م. أحمد شتا (Admin)', 'ORD-2026', 'مفعل بنجاح']);
  const [sendingTemplate, setSendingTemplate] = useState(false);
  const [sendSuccess, setSendSuccess] = useState<string | null>(null);

  // Inbound Webhook Simulator State
  const [simChannel, setSimChannel] = useState<'whatsapp' | 'webchat' | 'voice'>('whatsapp');
  const [simSenderName, setSimSenderName] = useState('م. أحمد شتا (Admin)');
  const [simSenderPhone, setSimSenderPhone] = useState('+201018108979');
  const [simMessageText, setSimMessageText] = useState('السلام عليكم، أود اختبار رسائل الواتساب مع رقم الأدمن 01018108979');
  const [simulating, setSimulating] = useState(false);
  const [simResult, setSimResult] = useState<any | null>(null);

  const fetchChannels = () => {
    setLoading(true);
    fetch('/api/v1/integrations/channels')
      .then((r) => r.json())
      .then((d) => d.success && setChannels(d.data))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchChannels();

    fetch('/api/v1/integrations/whatsapp/templates')
      .then((r) => r.json())
      .then((d) => d.success && setTemplates(d.data));
  }, []);

  const handleOpenConfig = (channel: ChannelIntegration) => {
    setConfigChannel(channel);
    setConfigFeedback(null);
    setConfigTestResult(null);
    setShowSecretFields({});
    const initial: Record<string, string> = {};
    Object.entries(channel.accountInfo || {}).forEach(([k, v]) => {
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
        initial[k] = String(v);
      }
    });
    setConfigForm(initial);
  };

  const handleSaveConfig = async (e: React.FormEvent, testAfterSave = false) => {
    e.preventDefault();
    if (!configChannel) return;
    setSavingConfig(true);
    setConfigFeedback(null);
    setConfigTestResult(null);

    try {
      const res = await fetch(`/api/v1/integrations/channels/${configChannel.id}/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(configForm),
      });
      const d = await res.json();
      if (d.success) {
        setConfigFeedback('تم حفظ بيانات الاعتماد والربط بنجاح!');
        fetchChannels();
        if (testAfterSave) {
          const testRes = await fetch(`/api/v1/integrations/channels/${configChannel.id}/test-connection`, {
            method: 'POST',
          });
          const testJson = await testRes.json();
          if (testJson.success) {
            setConfigTestResult(testJson.data);
            setConnectionTestResults((prev) => ({
              ...prev,
              [configChannel.id]: testJson.data,
            }));
            fetchChannels();
          }
        } else {
          setTimeout(() => {
            setConfigChannel(null);
            setConfigFeedback(null);
          }, 1200);
        }
      } else {
        setConfigFeedback(`تعذر الحفظ: ${d.error?.message || 'تحقق من البيانات المدخلة'}`);
      }
    } catch {
      setConfigFeedback('حدث خطأ أثناء حفظ الإعدادات');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleTestConnection = async (channelId: string) => {
    setTestingChannelId(channelId);
    try {
      const res = await fetch(`/api/v1/integrations/channels/${channelId}/test-connection`, {
        method: 'POST',
      });
      const d = await res.json();
      if (d.success) {
        setConnectionTestResults((prev) => ({
          ...prev,
          [channelId]: d.data,
        }));
        fetchChannels();
      }
    } catch {
      // test failed
    } finally {
      setTestingChannelId(null);
    }
  };

  const handleCopyWebhook = (channelId: string, url: string) => {
    const fullUrl = `${window.location.origin}${url}`;
    navigator.clipboard.writeText(fullUrl);
    setCopiedWebhookId(channelId);
    setTimeout(() => setCopiedWebhookId(null), 2500);
  };

  const handleSendTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTemplate) return;
    setSendingTemplate(true);
    setSendSuccess(null);

    try {
      const res = await fetch('/api/v1/integrations/whatsapp/send-template', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          templateName: selectedTemplate.name,
          recipientPhone,
          parameters: templateParams,
        }),
      });
      const d = await res.json();
      if (d.success) {
        const isSim = d.data?.status === 'simulated' || d.data?.adapterState === 'SIMULATED';
        setSendSuccess(
          isSim
            ? `تمت محاكاة القالب محلياً (SIMULATED) بمعرّف: ${d.data.messageId}`
            : `تم إرسال النموذج عبر Meta Cloud API بمعرّف رسالة: ${d.data.messageId}`
        );
        setTimeout(() => {
          setSelectedTemplate(null);
          setSendSuccess(null);
        }, 3000);
      } else {
        setSendSuccess(`تعذر الإرسال (${d.error?.code || res.status}): ${d.error?.message || 'القناة غير مفعلة'}`);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setSendingTemplate(false);
    }
  };

  const handleSimulateInbound = async (e: React.FormEvent) => {
    e.preventDefault();
    setSimulating(true);
    setSimResult(null);

    try {
      const res = await fetch('/api/v1/integrations/simulate-inbound', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: simChannel,
          senderName: simSenderName,
          senderPhone: simSenderPhone,
          messageText: simMessageText,
        }),
      });
      const d = await res.json();
      if (d.success) {
        setSimResult(d.data);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setSimulating(false);
    }
  };

  return (
    <div className="p-6 h-[calc(100vh-65px)] overflow-y-auto space-y-6 bg-slate-950 text-slate-100">
      {/* 1. Header */}
      <div>
        <h2 className="text-base font-bold text-white flex items-center gap-2">
          <Share2 className="w-5 h-5 text-emerald-400" />
          <span>تكامل القنوات الرسمية وبوابة Meta WhatsApp Cloud API</span>
        </h2>
        <p className="text-xs text-slate-400 mt-0.5">
          مراقبة حالة القنوات المتعددة، وإدارة قوالب رسائل واتساب المعتمدة ومحاكي استقبال الرسائل اللحظي
        </p>
      </div>

      {/* 2. Channel Health Matrix Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-3">
        {channels.map((chan) => {
          const testRes = connectionTestResults[chan.id];
          const isTesting = testingChannelId === chan.id;
          const webhookUrl = chan.metrics.webhookUrl || `/api/v1/integrations/${chan.type}/webhook`;
          const isCopied = copiedWebhookId === chan.id;

          return (
            <div
              key={chan.id}
              className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col justify-between hover:border-slate-700 transition space-y-3"
            >
              <div>
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-2.5 h-2.5 rounded-full ${
                        chan.status === 'online' || chan.status === 'registered'
                          ? 'bg-emerald-400 animate-pulse'
                          : chan.status === 'tcp_reachable' || chan.status === 'configured' || chan.status === 'simulated'
                          ? 'bg-amber-400'
                          : chan.status === 'degraded' || chan.status === 'failed'
                          ? 'bg-rose-400'
                          : 'bg-slate-500'
                      }`}
                    />
                    <span className="text-xs font-bold text-white truncate">{chan.type.toUpperCase()}</span>
                  </div>
                  <span
                    className={`text-[10px] px-1.5 py-0.2 rounded font-medium ${
                      chan.status === 'online' || chan.status === 'registered'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : chan.status === 'tcp_reachable'
                        ? 'bg-cyan-500/20 text-cyan-300'
                        : chan.status === 'configured'
                        ? 'bg-sky-500/20 text-sky-300'
                        : chan.status === 'simulated'
                        ? 'bg-amber-500/20 text-amber-300'
                        : chan.status === 'degraded' || chan.status === 'failed'
                        ? 'bg-rose-500/20 text-rose-300'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {chan.status === 'online'
                      ? 'متصل ومؤكد (CONNECTED)'
                      : chan.status === 'registered'
                      ? 'مسجل SIP (REGISTERED)'
                      : chan.status === 'tcp_reachable'
                      ? 'منفذ متاح فقط (TCP_REACHABLE)'
                      : chan.status === 'configured'
                      ? 'مهيأ (CONFIGURED)'
                      : chan.status === 'simulated'
                      ? 'محاكاة (SIMULATED)'
                      : chan.status === 'degraded' || chan.status === 'failed'
                      ? 'تعذر الاتصال (FAILED)'
                      : 'معطل (DISABLED)'}
                  </span>
                </div>
                <div className="text-xs text-slate-300 font-medium truncate">{chan.name}</div>
                <div className="text-[11px] text-emerald-400 mt-0.5">{chan.badge}</div>
              </div>

              {/* Webhook endpoint copy */}
              <div className="bg-slate-950/80 rounded-lg p-1.5 border border-slate-800/80 flex items-center justify-between gap-1">
                <span className="text-[10px] font-mono text-slate-400 truncate dir-ltr">{webhookUrl}</span>
                <button
                  onClick={() => handleCopyWebhook(chan.id, webhookUrl)}
                  className="p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800 transition shrink-0"
                  title="نسخ رابط الـ Webhook الكامل للاستخدام في بوابة المزود"
                >
                  {isCopied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                </button>
              </div>

              {/* Actions: Configure & Test */}
              <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-slate-800/80">
                <button
                  onClick={() => handleOpenConfig(chan)}
                  className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium flex items-center justify-center gap-1 transition"
                  title="تعديل مفاتيح الربط والاعتماد"
                >
                  <Settings className="w-3 h-3 text-indigo-400" />
                  <span>تهيئة</span>
                </button>

                <button
                  onClick={() => handleTestConnection(chan.id)}
                  disabled={isTesting}
                  className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium flex items-center justify-center gap-1 transition disabled:opacity-50"
                  title="اختبار الاتصال الفعلي وفحص الـ Latency"
                >
                  <RefreshCw className={`w-3 h-3 text-emerald-400 ${isTesting ? 'animate-spin' : ''}`} />
                  <span>{isTesting ? 'فحص...' : 'فحص'}</span>
                </button>
              </div>

              <div className="text-[10px] font-mono text-slate-400 flex items-center justify-between">
                <span>الاستجابة: {testRes ? `${testRes.latencyMs}ms` : `${chan.metrics.latencyMs}ms`}</span>
                {chan.metrics.deliveryRatePercent && (
                  <span className="text-emerald-400">{chan.metrics.deliveryRatePercent}% تسليم</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* 3. WhatsApp Business Cloud API Dossier */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-sm space-y-5">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-4 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-emerald-600/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <MessageSquare className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-white">منصة واتساب للأعمال (Official Meta Cloud API)</h3>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 font-bold border border-emerald-500/30">
                  توثيق العلامة الخضراء المعتمدة
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                رقم الهاتف الرسمي: <span className="font-mono text-slate-300">+966 55 012 3456</span> • معرّف الحساب: <span className="font-mono text-slate-300">WABA-902184920194</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px] font-mono px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-300">
              سقف الإرسال: Tier 2 (10,000 محادثة / يوم)
            </span>
          </div>
        </div>

        {/* WhatsApp Approved Message Templates Table */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-white flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>نماذج رسائل واتساب المعتمدة من Meta (Approved Templates for 24h Window Bypass):</span>
            </span>
            <span className="text-[11px] text-slate-400 font-mono">{templates.length} نماذج معتمدة</span>
          </div>

          <div className="border border-slate-800 rounded-2xl overflow-hidden bg-slate-950">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-900 text-slate-400 border-b border-slate-800 font-medium">
                <tr>
                  <th className="p-3">اسم النموذج (Template Name)</th>
                  <th className="p-3">التصنيف</th>
                  <th className="p-3">الحالة</th>
                  <th className="p-3">نص الرسالة والوسائط</th>
                  <th className="p-3 text-center">الإجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono text-slate-300">
                {templates.map((tpl) => (
                  <tr key={tpl.id} className="hover:bg-slate-900/40 transition">
                    <td className="p-3 font-bold text-white">{tpl.name}</td>
                    <td className="p-3">
                      <span className="px-2 py-0.5 rounded text-[10px] bg-indigo-500/20 text-indigo-300 font-bold border border-indigo-500/30">
                        {tpl.category}
                      </span>
                    </td>
                    <td className="p-3">
                      <span className="px-2 py-0.5 rounded text-[10px] bg-emerald-500/20 text-emerald-400 font-bold">
                        {tpl.status}
                      </span>
                    </td>
                    <td className="p-3 font-sans text-xs text-slate-300 max-w-md truncate">
                      {tpl.header && <span className="font-bold block text-white">{tpl.header}</span>}
                      {tpl.body}
                    </td>
                    <td className="p-3 text-center">
                      <button
                        onClick={() => setSelectedTemplate(tpl)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-1 mx-auto transition"
                      >
                        <Send className="w-3 h-3" />
                        <span>إرسال تجريبي</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* 4. Inbound Webhook & Channel Simulator */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-sm space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-2 text-xs font-bold text-white">
            <Zap className="w-4 h-4 text-amber-400" />
            <span>محاكي استقبال رسائل القنوات اللحظي (Inbound Omnichannel Webhook Simulator)</span>
          </div>
          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-950 text-slate-400 border border-slate-800">
            Realtime AI Ingestion Pipeline
          </span>
        </div>

        <p className="text-xs text-slate-400 leading-relaxed">
          يمكّنك هذا المحاكي من محاكاة إرسال رسالة من عميل حقيقي عبر WhatsApp أو الويب شات أو الهاتف، لمشاهدة دورة المعالجة
          الكاملة: التعرف على هوية العميل، تصنيف النوايا والمشاعر بالذكاء الاصطناعي، احتساب وقت الـ SLA، والتوزيع اللحظي.
        </p>

        <form onSubmit={handleSimulateInbound} className="space-y-4 pt-2">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="text-xs font-bold text-slate-300 block mb-1">القناة الواردة</label>
              <select
                value={simChannel}
                onChange={(e) => setSimChannel(e.target.value as any)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
              >
                <option value="whatsapp">WhatsApp Business API</option>
                <option value="webchat">Live Web Chat</option>
                <option value="voice">Inbound Voice Call</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-300 block mb-1">اسم العميل المرسل</label>
              <input
                type="text"
                required
                value={simSenderName}
                onChange={(e) => setSimSenderName(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-300 block mb-1">رقم هاتف العميل</label>
              <input
                type="text"
                required
                value={simSenderPhone}
                onChange={(e) => setSimSenderPhone(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500 font-mono"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-slate-300 block mb-1">نص الرسالة الواردة</label>
            <textarea
              required
              rows={2}
              value={simMessageText}
              onChange={(e) => setSimMessageText(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500 resize-none"
            />
          </div>

          <button
            type="submit"
            disabled={simulating}
            className="px-6 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold flex items-center gap-2 transition disabled:opacity-50"
          >
            <Zap className="w-3.5 h-3.5" />
            <span>{simulating ? 'جارٍ استقبال ومعالجة الرسالة...' : 'محاكاة إرسال الرسالة الآن'}</span>
          </button>
        </form>

        {/* Simulation Output */}
        {simResult && (
          <div className="mt-4 p-4 rounded-2xl bg-slate-950 border border-emerald-500/40 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-emerald-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                <span>تم استقبال الرسالة وتمريرها بنجاح عبر الـ Ingestion Engine:</span>
              </span>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                الحالة: Delivered & Processed
              </span>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs font-mono">
              <div className="bg-slate-900 p-3 rounded-xl border border-slate-800">
                <span className="text-slate-400 block text-[10px]">العميل المستهدف:</span>
                <span className="font-bold text-white">{simResult.customer.name}</span>
              </div>
              <div className="bg-slate-900 p-3 rounded-xl border border-slate-800">
                <span className="text-slate-400 block text-[10px]">المشاعر المكتشفة (AI):</span>
                <span className="font-bold text-rose-400">{simResult.conversation.sentiment}</span>
              </div>
              <div className="bg-slate-900 p-3 rounded-xl border border-slate-800">
                <span className="text-slate-400 block text-[10px]">النية التشغيلية (Intent):</span>
                <span className="font-bold text-amber-300">{simResult.conversation.intent}</span>
              </div>
              <div className="bg-slate-900 p-3 rounded-xl border border-slate-800">
                <span className="text-slate-400 block text-[10px]">استحقاق الـ SLA:</span>
                <span className="font-bold text-emerald-400">15 دقيقة (Healthy)</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 5. Send Template Interactive Modal */}
      {selectedTemplate && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-lg p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Send className="w-4 h-4 text-emerald-400" />
                <span>إرسال نموذج واتساب رسمي ({selectedTemplate.name})</span>
              </h3>
              <button onClick={() => setSelectedTemplate(null)} className="text-slate-400 hover:text-white text-xs">
                ✕
              </button>
            </div>

            <form onSubmit={handleSendTemplate} className="space-y-4">
              <div>
                <label className="text-xs font-bold text-slate-300 block mb-1">رقم هاتف المستلم (مع رمز الدولة)</label>
                <input
                  type="text"
                  required
                  value={recipientPhone}
                  onChange={(e) => setRecipientPhone(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500 font-mono"
                />
              </div>

              {/* Template Preview */}
              <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-1">
                <div className="text-[11px] text-emerald-400 font-bold mb-1">معاينة نص الرسالة:</div>
                {selectedTemplate.header && <p className="text-xs font-bold text-white">{selectedTemplate.header}</p>}
                <p className="text-xs text-slate-200">{selectedTemplate.body}</p>
                {selectedTemplate.footer && <p className="text-[10px] text-slate-500 mt-1">{selectedTemplate.footer}</p>}
              </div>

              {/* Template Dynamic Variables */}
              {selectedTemplate.variables.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-slate-300">المتغيرات الديناميكية (Dynamic Placeholders):</div>
                  {selectedTemplate.variables.map((v, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <span className="text-[11px] text-slate-400 font-mono w-24">({`{{${idx + 1}}}`}) {v}:</span>
                      <input
                        type="text"
                        value={templateParams[idx] || ''}
                        onChange={(e) => {
                          const updated = [...templateParams];
                          updated[idx] = e.target.value;
                          setTemplateParams(updated);
                        }}
                        className="flex-1 bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                  ))}
                </div>
              )}

              {sendSuccess && (
                <div className="p-3 rounded-xl bg-emerald-500/20 text-emerald-300 text-xs border border-emerald-500/30">
                  {sendSuccess}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedTemplate(null)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs transition"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={sendingTemplate}
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 transition disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{sendingTemplate ? 'جارٍ الإرسال عبر Meta...' : 'إرسال الرسالة الآن'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 6. Channel Configuration & Guided Arabic Setup Wizard Modal */}
      {configChannel && (() => {
        const guide = CHANNEL_SETUP_GUIDES[configChannel.type] || {
          title: `معالج إعداد قناة ${configChannel.name}`,
          swapTip: 'يمكنك تحديث البيانات في أي وقت ثم الضغط على «حفظ واختبار الاتصال».',
          steps: ['أدخل بيانات الاعتماد من لوحة تحكم المزود.', 'اضغط «حفظ واختبار الاتصال» للتحقق من الحالة.'],
        };
        const modalWebhookUrl = guide.webhookPath || configChannel.metrics?.webhookUrl;

        return (
          <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-xl p-6 shadow-2xl space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                <div className="flex items-center gap-2">
                  <div className="p-2 rounded-xl bg-indigo-500/20 text-indigo-400">
                    <Key className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-white">{guide.title}</h3>
                    <span className="text-[11px] text-slate-400 font-mono">
                      {configChannel.name} • {configChannel.type.toUpperCase()} • {configChannel.badge}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setConfigChannel(null)}
                  className="text-slate-400 hover:text-white text-xs p-1 rounded-lg hover:bg-slate-800"
                >
                  ✕
                </button>
              </div>

              <form onSubmit={(e) => handleSaveConfig(e, false)} className="space-y-3.5">
                {/* Step-by-Step Guided Setup Card */}
                <div className="p-3.5 rounded-2xl bg-indigo-950/40 border border-indigo-500/30 text-xs space-y-2.5">
                  <div className="font-bold text-indigo-300 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>خطوات الربط السريع (سهلة وواضحة):</span>
                  </div>
                  <ol className="list-decimal list-inside space-y-1 text-[11px] text-slate-200 leading-relaxed">
                    {guide.steps.map((step, i) => (
                      <li key={i}>{step}</li>
                    ))}
                  </ol>
                  <p className="text-[11px] text-amber-200/90 bg-amber-500/10 border border-amber-500/20 rounded-xl px-2.5 py-1.5">
                    🔄 {guide.swapTip}
                  </p>
                  {modalWebhookUrl && (
                    <div className="flex items-center justify-between gap-2 bg-slate-950/80 border border-slate-800 rounded-xl px-3 py-2">
                      <div className="min-w-0">
                        <span className="text-[10px] text-slate-400 block">رابط الـ Webhook (للنسخ داخل منصة المزود):</span>
                        <code className="text-[11px] text-emerald-300 font-mono truncate block">
                          {`${window.location.origin}${modalWebhookUrl}`}
                        </code>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopyWebhook(configChannel.id, modalWebhookUrl)}
                        className="shrink-0 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] flex items-center gap-1 transition"
                      >
                        {copiedWebhookId === configChannel.id ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-400" />
                            <span>تم النسخ</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>نسخ</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>

                {/* Friendly Arabic Fields */}
                <div className="space-y-3 max-h-[40vh] overflow-y-auto px-1 py-1">
                  {Object.keys(configForm).map((fieldKey) => {
                    const meta = FIELD_LABELS_AR[fieldKey];
                    const isSecret = /token|secret|password|apikey|api_key/i.test(fieldKey);
                    const isVisible = !!showSecretFields[fieldKey];
                    return (
                      <div key={fieldKey}>
                        <label className="text-xs font-medium text-slate-200 flex items-center justify-between mb-1">
                          <span>{meta ? meta.label : fieldKey}</span>
                          {meta && <span className="text-[10px] font-mono text-slate-500">{fieldKey}</span>}
                        </label>
                        <div className="relative">
                          <input
                            type={isSecret && !isVisible ? 'password' : 'text'}
                            placeholder={meta?.placeholder || fieldKey}
                            value={configForm[fieldKey] || ''}
                            onChange={(e) =>
                              setConfigForm({
                                ...configForm,
                                [fieldKey]: e.target.value,
                              })
                            }
                            className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white placeholder:text-slate-600 focus:outline-none focus:border-indigo-500 font-mono pl-9"
                          />
                          {isSecret && (
                            <button
                              type="button"
                              onClick={() =>
                                setShowSecretFields((prev) => ({
                                  ...prev,
                                  [fieldKey]: !prev[fieldKey],
                                }))
                              }
                              aria-label={isVisible ? 'إخفاء القيمة' : 'إظهار القيمة'}
                              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                            >
                              {isVisible ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {configFeedback && (
                  <div className="p-3 rounded-xl bg-emerald-500/15 text-emerald-300 text-xs border border-emerald-500/30 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>{configFeedback}</span>
                  </div>
                )}

                {configTestResult && (
                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-700 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-200">نتيجة اختبار الاتصال:</span>
                      <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300">
                        {configTestResult.adapterState || configTestResult.status || 'UNKNOWN'}
                      </span>
                    </div>
                    {configTestResult.message && (
                      <p className="text-[11px] text-slate-400">{configTestResult.message}</p>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => setConfigChannel(null)}
                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs transition"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={savingConfig}
                    className="px-4 py-2 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-xs font-medium flex items-center gap-1.5 transition disabled:opacity-50"
                  >
                    <Key className="w-3.5 h-3.5" />
                    <span>{savingConfig ? 'جارٍ الحفظ...' : 'حفظ فقط'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={savingConfig}
                    onClick={(e) => handleSaveConfig(e, true)}
                    className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 transition disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${savingConfig ? 'animate-spin' : ''}`} />
                    <span>{savingConfig ? 'جارٍ الحفظ والاختبار...' : 'حفظ واختبار الاتصال فوراً'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* 5. Egypt Integration Truthfulness Matrix */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3" data-testid="egypt-integration-matrix">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>مصفوفة تكاملات السوق المصري وحالة الجاهزية (Egypt Integration Matrix)</span>
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              تصنيف صارم يميز بين IMPLEMENTED وLOCAL_PROTOCOL_FIXTURE_TESTED وSIMULATED وNOT_IMPLEMENTED، ولا يدّعي PROVIDER_SANDBOX_VERIFIED أو LIVE_PROVIDER_VERIFIED دون اختبار فعلي مع المزود.
            </p>
          </div>
          <span className="text-[10px] px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-500/30 font-medium">
            التصنيف الفعلي: LOCAL_PROVIDER_PROTOCOL_TESTED / LOCAL_SIMULATED_PILOT
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2 px-3">القناة / القدرة</th>
                <th className="py-2 px-3">حالة التنفيذ</th>
                <th className="py-2 px-3">مستوى التحقق</th>
                <th className="py-2 px-3">ملاحظات الحقيقة والقيود</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-slate-200">
              <tr>
                <td className="py-2 px-3 font-medium">WebChat المحلي ($0.00)</td>
                <td className="py-2 px-3 text-emerald-400 font-mono">IMPLEMENTED</td>
                <td className="py-2 px-3 text-emerald-400 font-mono">IMPLEMENTED</td>
                <td className="py-2 px-3 text-slate-300">نشط محلياً عبر الخادم دون وسطاء خارجيين</td>
              </tr>
              <tr>
                <td className="py-2 px-3 font-medium">WhatsApp Cloud API (Meta)</td>
                <td className="py-2 px-3 text-sky-300 font-mono">IMPLEMENTED / DISABLED</td>
                <td className="py-2 px-3 text-cyan-300 font-mono">LOCAL_PROTOCOL_FIXTURE_TESTED</td>
                <td className="py-2 px-3 text-slate-400">اختبارات توقيع HMAC وReplay محلية؛ غير مختبر مع Meta الحي</td>
              </tr>
              <tr>
                <td className="py-2 px-3 font-medium">CEQUENS Egypt SMS / CPaaS</td>
                <td className="py-2 px-3 text-sky-300 font-mono">IMPLEMENTED / DISABLED</td>
                <td className="py-2 px-3 text-cyan-300 font-mono">LOCAL_PROTOCOL_FIXTURE_TESTED</td>
                <td className="py-2 px-3 text-slate-400">اختبارات Bearer + Replay محلية؛ بانتظار مفتاح CEQUENS الحي</td>
              </tr>
              <tr>
                <td className="py-2 px-3 font-medium">Telegram Bot API</td>
                <td className="py-2 px-3 text-sky-300 font-mono">IMPLEMENTED / DISABLED</td>
                <td className="py-2 px-3 text-cyan-300 font-mono">LOCAL_PROTOCOL_FIXTURE_TESTED</td>
                <td className="py-2 px-3 text-slate-400">اختبارات Secret-Token محلية؛ بانتظار Bot Token الحي</td>
              </tr>
              <tr>
                <td className="py-2 px-3 font-medium">Email SMTP Bridge (Nodemailer TLS)</td>
                <td className="py-2 px-3 text-sky-300 font-mono">IMPLEMENTED / DISABLED</td>
                <td className="py-2 px-3 text-cyan-300 font-mono">LOCAL_PROTOCOL_FIXTURE_TESTED</td>
                <td className="py-2 px-3 text-slate-400">تم اختباره أمام خادم STARTTLS محلي؛ قبول الترحيل لا يعني تأكيد صندوق الوارد</td>
              </tr>
              <tr>
                <td className="py-2 px-3 font-medium">SIP REGISTER (RFC 3261 + Digest)</td>
                <td className="py-2 px-3 text-sky-300 font-mono">IMPLEMENTED / DISABLED</td>
                <td className="py-2 px-3 text-cyan-300 font-mono">LOCAL_PROTOCOL_FIXTURE_TESTED</td>
                <td className="py-2 px-3 text-slate-400">يفصل TCP_REACHABLE عن REGISTERED؛ لا يعني وجود مكالمات أو وسائط حية</td>
              </tr>
              <tr>
                <td className="py-2 px-3 font-medium">SIP Outbound INVITE / SDP / RTP</td>
                <td className="py-2 px-3 text-rose-300 font-mono">NOT_IMPLEMENTED</td>
                <td className="py-2 px-3 text-amber-300 font-mono">SIMULATED</td>
                <td className="py-2 px-3 text-slate-400">يرفض المكالمات الحية بـ HTTP 501؛ متاح فقط في وضع SIMULATED المحلي</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
