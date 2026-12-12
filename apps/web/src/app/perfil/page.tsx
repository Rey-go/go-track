'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, MessageCircle, Moon, Smartphone, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge, Button, Card, ErrorBox, Field, Input, PageHeader, Spinner } from '@/components/ui';
import { errorMessage, unwrap, useApi, useMe, usePermissions } from '@/lib/api';
import { ROLE_LABEL, formatDateTime } from '@/lib/format';
import { needsInstallForPush, pushSupported, subscribeToPush } from '@/lib/push';
import type { Schema } from '@go-track/sdk';

const CATEGORIES: { key: Schema<'NotificationCategory'>; label: string; hint: string }[] = [
  { key: 'tickets', label: 'Tickets', hint: 'Nuevos, asignados y cambios de estado' },
  { key: 'mentions', label: 'Comentarios y menciones', hint: 'Cuando te escriben o te mencionan' },
  { key: 'sla', label: 'Alertas de SLA', hint: 'Al 75 %, 90 % y al vencer' },
  { key: 'time', label: 'Horas', hint: 'Por aprobar, aprobadas o rechazadas' },
  { key: 'billing', label: 'Facturación', hint: 'Hitos listos y pagos recibidos' },
];

const CHANNELS: { key: Schema<'NotificationChannel'>; label: string }[] = [
  { key: 'push', label: 'Push' },
  { key: 'email', label: 'Correo' },
  { key: 'teams', label: 'Teams' },
  { key: 'whatsapp', label: 'WhatsApp' },
];

export default function ProfilePage() {
  const me = useMe();
  const perms = usePermissions();
  return (
    <>
      <PageHeader title="Mi perfil" subtitle="Tus datos y cómo quieres que go-track te avise." />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-6">
          <NotificationSettings />
        </div>
        <div className="space-y-6">
          <Card title="Cuenta">
            {me.data ? (
              <dl className="space-y-2 text-sm">
                <div>
                  <dt className="text-xs text-slate-500">Nombre</dt>
                  <dd className="font-medium">{me.data.displayName}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Correo</dt>
                  <dd>{me.data.email}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Roles</dt>
                  <dd className="mt-1 flex flex-wrap gap-1">
                    {(perms.data?.roles ?? []).map((r) => (
                      <Badge key={r} tone="navy">
                        {ROLE_LABEL[r]}
                      </Badge>
                    ))}
                  </dd>
                </div>
              </dl>
            ) : (
              <Spinner />
            )}
          </Card>
          <PushDevices />
          <WhatsApp />
        </div>
      </div>
    </>
  );
}

function NotificationSettings() {
  const api = useApi();
  const qc = useQueryClient();
  const settings = useQuery({
    queryKey: ['notification-settings'],
    queryFn: () => unwrap(api.GET('/me/notification-settings')),
  });
  const save = useMutation({
    mutationFn: (body: Schema<'UpdateNotificationSettingsRequest'>) =>
      unwrap(api.PUT('/me/notification-settings', { body })),
    onSuccess: (data) => qc.setQueryData(['notification-settings'], data),
  });
  const [quiet, setQuiet] = useState<{ start: string; end: string } | null>(null);
  useEffect(() => {
    if (settings.data) setQuiet(settings.data.quietHours);
  }, [settings.data]);

  if (settings.isLoading || !settings.data) return <Spinner />;
  const s = settings.data;
  const channels = CHANNELS.filter((c) => s.availableChannels.includes(c.key));

  return (
    <>
      <Card
        title={
          <span className="flex items-center gap-2">
            <BellRing className="size-4" /> Qué te avisamos y por dónde
          </span>
        }
      >
        <p className="mb-4 text-sm text-slate-500">
          Siempre verás todo en la campana de go-track. Aquí eliges qué más quieres recibir fuera de
          la app.
        </p>
        {channels.length === 0 ? (
          <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">
            Por ahora los avisos llegan solo a la campana: push, correo, Teams y WhatsApp aún no
            están configurados en esta instalación.
          </p>
        ) : (
          <div className="-mx-4 overflow-x-auto">
            <table className="w-full min-w-[28rem] text-sm">
              <thead>
                <tr className="text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-2 text-left font-medium">Aviso</th>
                  {channels.map((c) => (
                    <th key={c.key} className="px-2 py-2 text-center font-medium">
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {CATEGORIES.map((cat) => (
                  <tr key={cat.key} className="border-t border-slate-100">
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-800">{cat.label}</p>
                      <p className="text-xs text-slate-500">{cat.hint}</p>
                    </td>
                    {channels.map((c) => (
                      <td key={c.key} className="px-2 py-3 text-center">
                        <input
                          type="checkbox"
                          className="size-5 accent-navy-900"
                          aria-label={`${cat.label} por ${c.label}`}
                          checked={s.channels[cat.key][c.key]}
                          onChange={(e) =>
                            save.mutate({
                              channels: {
                                [cat.key]: { ...s.channels[cat.key], [c.key]: e.target.checked },
                              },
                            })
                          }
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {channels.length > 0 && channels.length < CHANNELS.length && (
          <p className="mt-3 text-xs text-slate-500">
            Canales aún no configurados en esta instalación:{' '}
            {CHANNELS.filter((c) => !s.availableChannels.includes(c.key))
              .map((c) => c.label)
              .join(', ')}
            .
          </p>
        )}
        {save.error && <ErrorBox message={errorMessage(save.error)} />}
      </Card>

      <Card
        title={
          <span className="flex items-center gap-2">
            <Moon className="size-4" /> Horario de silencio
          </span>
        }
      >
        <p className="mb-3 text-sm text-slate-500">
          Fuera de horario no te molestamos: los avisos esperan a la mañana. Las alertas críticas
          (SLA vencido de un P1) llegan igual.
        </p>
        <label className="mb-3 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-navy-900"
            checked={quiet !== null}
            onChange={(e) => {
              const next = e.target.checked ? { start: '20:00', end: '08:00' } : null;
              setQuiet(next);
              save.mutate({ quietHours: next });
            }}
          />
          Activar horario de silencio
        </label>
        {quiet && (
          <div className="grid grid-cols-2 gap-3 sm:max-w-sm">
            <Field label="Desde">
              <Input
                type="time"
                value={quiet.start}
                onChange={(e) => setQuiet({ ...quiet, start: e.target.value })}
                onBlur={() => save.mutate({ quietHours: quiet })}
              />
            </Field>
            <Field label="Hasta">
              <Input
                type="time"
                value={quiet.end}
                onChange={(e) => setQuiet({ ...quiet, end: e.target.value })}
                onBlur={() => save.mutate({ quietHours: quiet })}
              />
            </Field>
          </div>
        )}
        <p className="mt-3 text-xs text-slate-500">
          Zona horaria: {s.timezone}
          {s.timezone !== Intl.DateTimeFormat().resolvedOptions().timeZone && (
            <>
              {' · '}
              <button
                className="text-navy-700 underline"
                onClick={() =>
                  save.mutate({ timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })
                }
              >
                usar la de este dispositivo ({Intl.DateTimeFormat().resolvedOptions().timeZone})
              </button>
            </>
          )}
        </p>
      </Card>
    </>
  );
}

function PushDevices() {
  const api = useApi();
  const qc = useQueryClient();
  const config = useQuery({
    queryKey: ['push-config'],
    queryFn: () => unwrap(api.GET('/me/push-subscriptions')),
  });
  const [error, setError] = useState<string | null>(null);
  const enable = useMutation({
    mutationFn: async () => {
      const sub = await subscribeToPush(config.data!.publicKey!);
      return unwrap(api.POST('/me/push-subscriptions', { body: sub }));
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['push-config'] }),
    onError: (e) => setError(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      unwrap(
        api.DELETE('/me/push-subscriptions/{subscriptionId}', {
          params: { path: { subscriptionId: id } },
        }),
      ),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['push-config'] }),
  });

  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <Smartphone className="size-4" /> Notificaciones push
        </span>
      }
    >
      {config.isLoading ? (
        <Spinner />
      ) : !config.data?.publicKey ? (
        <p className="text-sm text-slate-500">
          El push aún no está configurado en esta instalación.
        </p>
      ) : (
        <div className="space-y-3">
          {needsInstallForPush() ? (
            <p className="rounded-lg bg-navy-50 p-3 text-sm text-navy-800">
              En iPhone, primero instala go-track: toca <strong>Compartir</strong> →{' '}
              <strong>Agregar a inicio</strong>, abre la app desde el ícono y vuelve aquí.
            </p>
          ) : pushSupported() ? (
            <Button
              variant="accent"
              className="w-full"
              loading={enable.isPending}
              onClick={() => {
                setError(null);
                enable.mutate();
              }}
            >
              Activar en este dispositivo
            </Button>
          ) : (
            <p className="text-sm text-slate-500">Este navegador no admite notificaciones push.</p>
          )}
          {error && <ErrorBox message={error} />}
          <ul className="divide-y divide-slate-100 text-sm">
            {config.data.subscriptions.map((s) => (
              <li key={s.id} className="flex items-center gap-2 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{deviceName(s.userAgent)}</span>
                  <span className="text-xs text-slate-500">
                    Desde {formatDateTime(s.createdAt)}
                  </span>
                </span>
                <button
                  onClick={() => remove.mutate(s.id)}
                  className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                  aria-label="Quitar dispositivo"
                >
                  <Trash2 className="size-4" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

function deviceName(ua: string | null): string {
  if (!ua) return 'Dispositivo';
  const os = /iphone|ipad/i.test(ua)
    ? 'iPhone/iPad'
    : /android/i.test(ua)
      ? 'Android'
      : /windows/i.test(ua)
        ? 'Windows'
        : /mac os/i.test(ua)
          ? 'Mac'
          : 'Dispositivo';
  const browser = /edg\//i.test(ua)
    ? 'Edge'
    : /chrome/i.test(ua)
      ? 'Chrome'
      : /firefox/i.test(ua)
        ? 'Firefox'
        : /safari/i.test(ua)
          ? 'Safari'
          : '';
  return browser ? `${browser} en ${os}` : os;
}

function WhatsApp() {
  const api = useApi();
  const qc = useQueryClient();
  const [code, setCode] = useState<Schema<'WhatsAppLinkCode'> | null>(null);
  const link = useQuery({
    queryKey: ['whatsapp'],
    queryFn: () => unwrap(api.GET('/me/whatsapp')),
    // Mientras hay un código pendiente, revisa cada 4 s si ya se vinculó.
    refetchInterval: (q) => (code && !q.state.data?.linked ? 4000 : false),
  });
  useEffect(() => {
    if (link.data?.linked) setCode(null);
  }, [link.data?.linked]);
  const start = useMutation({
    mutationFn: () => unwrap(api.POST('/me/whatsapp/link')),
    onSuccess: setCode,
  });
  const unlink = useMutation({
    mutationFn: () => unwrap(api.DELETE('/me/whatsapp')),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['whatsapp'] }),
  });
  const w = link.data;

  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <MessageCircle className="size-4" /> WhatsApp
        </span>
      }
    >
      {!w ? (
        <Spinner />
      ) : !w.enabled ? (
        <p className="text-sm text-slate-500">
          WhatsApp aún no está configurado en esta instalación.
        </p>
      ) : w.linked ? (
        <div className="space-y-3 text-sm">
          <p>
            Vinculado a <strong>{w.phone}</strong> desde {formatDateTime(w.linkedAt)}.
          </p>
          <p className="text-slate-500">
            Escribe <code>ayuda</code> al número de Go
            {w.businessNumber ? ` (${w.businessNumber})` : ''} para ver los comandos: mis tickets,
            tomar, comentar, resolver y cargar horas.
          </p>
          <Button
            variant="secondary"
            size="sm"
            loading={unlink.isPending}
            onClick={() => unlink.mutate()}
          >
            Desvincular
          </Button>
        </div>
      ) : code ? (
        <div className="space-y-3 text-sm">
          <p>
            Envía este mensaje desde tu WhatsApp{w.businessNumber ? ` al ${w.businessNumber}` : ''}:
          </p>
          <p className="rounded-lg bg-slate-100 p-3 text-center font-mono text-lg font-semibold tracking-widest text-navy-900">
            {code.message}
          </p>
          {code.url && (
            <a
              href={code.url}
              target="_blank"
              rel="noreferrer"
              className="flex h-10 items-center justify-center rounded-lg bg-[#25d366] font-medium text-white hover:bg-[#1ebe5a]"
            >
              Abrir WhatsApp
            </a>
          )}
          <p className="text-xs text-slate-500">
            El código vence el {formatDateTime(code.expiresAt)} · esta página se actualiza sola al
            vincular.
          </p>
        </div>
      ) : (
        <div className="space-y-3 text-sm">
          <p className="text-slate-500">
            Recibe avisos y gestiona tickets o carga horas desde WhatsApp.
          </p>
          <Button className="w-full" loading={start.isPending} onClick={() => start.mutate()}>
            Vincular mi WhatsApp
          </Button>
          {start.error && <ErrorBox message={errorMessage(start.error)} />}
        </div>
      )}
    </Card>
  );
}
