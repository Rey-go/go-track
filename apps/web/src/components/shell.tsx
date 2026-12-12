'use client';

import { useQuery } from '@tanstack/react-query';
import {
  BarChart3,
  Bell,
  Building2,
  Clock,
  FolderKanban,
  Home,
  LogOut,
  Menu,
  Receipt,
  ShieldCheck,
  Ticket,
  UserCircle,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ApiProvider, unwrap, useApi, useMe, usePermissions } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { GoScmLogo, Logo } from './logo';
import { SignIn } from './sign-in';
import { Spinner, cx } from './ui';

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  permission?: string;
}

const NAV: NavItem[] = [
  { href: '/', label: 'Inicio', icon: Home },
  { href: '/tickets', label: 'Tickets', icon: Ticket, permission: 'tickets:read' },
  { href: '/proyectos', label: 'Proyectos', icon: FolderKanban, permission: 'projects:read' },
  { href: '/horas', label: 'Mis horas', icon: Clock, permission: 'time:log' },
  { href: '/horas/aprobar', label: 'Aprobar horas', icon: ShieldCheck, permission: 'time:approve' },
  { href: '/facturas', label: 'Facturación', icon: Receipt, permission: 'billing:read' },
  { href: '/informes', label: 'Informes', icon: BarChart3, permission: 'time:read-team' },
  { href: '/admin/clientes', label: 'Clientes', icon: Building2, permission: 'clients:manage' },
  { href: '/admin/costos', label: 'Costos', icon: Wallet, permission: 'billing:manage' },
  { href: '/admin/usuarios', label: 'Usuarios', icon: Users, permission: 'users:manage' },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { status, error } = useAuth();
  const pathname = usePathname();

  if (status === 'loading') {
    return (
      <div className="grid min-h-screen place-items-center bg-navy-900">
        <Spinner label="Entrando…" />
      </div>
    );
  }
  if (status !== 'signed-in') return <SignIn error={error} />;
  return (
    <ApiProvider>
      <Frame>{children}</Frame>
    </ApiProvider>
  );
}

function isActive(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/';
  if (href === '/horas') return pathname === '/horas';
  return pathname === href || pathname.startsWith(`${href}/`);
}

function Frame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { can, isLoading } = usePermissions();
  const [drawer, setDrawer] = useState(false);
  useEffect(() => setDrawer(false), [pathname]);

  const items = NAV.filter((item) => !item.permission || can(item.permission));

  return (
    <div className="min-h-screen lg:pl-64">
      {/* Barra lateral (escritorio) y cajón (móvil) */}
      <aside
        className={cx(
          'fixed inset-y-0 left-0 z-40 flex w-64 flex-col bg-navy-900 transition-transform lg:translate-x-0',
          drawer ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex h-16 items-center justify-between px-5">
          <Link href="/">
            <Logo />
          </Link>
          <button
            className="text-white/70 lg:hidden"
            onClick={() => setDrawer(false)}
            aria-label="Cerrar menú"
          >
            <X className="size-5" />
          </button>
        </div>
        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-2" aria-label="Principal">
          {!isLoading &&
            items.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={cx(
                  'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                  isActive(pathname, item.href)
                    ? 'bg-white/10 text-white'
                    : 'text-navy-100 hover:bg-white/5 hover:text-white',
                )}
              >
                <item.icon
                  className={cx('size-5', isActive(pathname, item.href) && 'text-amber-500')}
                />
                {item.label}
              </Link>
            ))}
        </nav>
        <UserBox />
      </aside>
      {drawer && (
        <div
          className="fixed inset-0 z-30 bg-navy-900/40 lg:hidden"
          onClick={() => setDrawer(false)}
          aria-hidden
        />
      )}

      <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur pt-[env(safe-area-inset-top)] lg:px-8">
        <button
          className="text-slate-600 lg:hidden"
          onClick={() => setDrawer(true)}
          aria-label="Abrir menú"
        >
          <Menu className="size-6" />
        </button>
        <Link href="/" className="flex items-end gap-1.5 lg:hidden" aria-label="Inicio">
          <GoScmLogo dark={false} className="h-5 w-auto" />
          <span className="font-semibold leading-none text-navy-900">track</span>
        </Link>
        <div className="flex-1" />
        <NotificationBell />
        <Link
          href="/perfil"
          className="rounded-full p-1.5 text-slate-600 hover:bg-slate-100"
          aria-label="Mi perfil"
        >
          <UserCircle className="size-6" />
        </Link>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 pb-24 lg:px-8 lg:pb-10">{children}</main>

      {/* Barra inferior en el teléfono */}
      <nav
        className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-4 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden"
        aria-label="Accesos rápidos"
      >
        {[NAV[0]!, NAV[1]!, NAV[3]!, { href: '/notificaciones', label: 'Avisos', icon: Bell }]
          .filter((item) => !('permission' in item) || !item.permission || can(item.permission))
          .map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={cx(
                'flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium',
                isActive(pathname, item.href) ? 'text-navy-900' : 'text-slate-500',
              )}
            >
              <item.icon
                className={cx('size-5', isActive(pathname, item.href) && 'text-amber-600')}
              />
              {item.label}
            </Link>
          ))}
      </nav>
    </div>
  );
}

function UserBox() {
  const { signOut } = useAuth();
  const me = useMe();
  return (
    <div className="border-t border-white/10 p-4">
      <p className="truncate text-sm font-medium text-white">{me.data?.displayName ?? '…'}</p>
      <p className="truncate text-xs text-navy-200">{me.data?.email}</p>
      <button
        onClick={() => void signOut()}
        className="mt-3 flex items-center gap-2 text-xs font-medium text-navy-200 hover:text-white"
      >
        <LogOut className="size-4" /> Cerrar sesión
      </button>
    </div>
  );
}

function NotificationBell() {
  const api = useApi();
  const unread = useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: async () =>
      (await unwrap(api.GET('/notifications', { params: { query: { limit: 1, unread: true } } })))
        .unreadCount,
    refetchInterval: 30_000,
  });
  // El service worker avisa cuando llega un push: se refresca de inmediato.
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === 'notification') void unread.refetch();
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [unread]);
  const count = unread.data ?? 0;
  return (
    <Link
      href="/notificaciones"
      className="relative rounded-full p-1.5 text-slate-600 hover:bg-slate-100"
      aria-label={count ? `Notificaciones (${count} sin leer)` : 'Notificaciones'}
    >
      <Bell className="size-6" />
      {count > 0 && (
        <span className="absolute -right-0.5 -top-0.5 grid min-w-5 place-items-center rounded-full bg-amber-500 px-1 text-[11px] font-bold text-navy-900">
          {count > 99 ? '99+' : count}
        </span>
      )}
    </Link>
  );
}
