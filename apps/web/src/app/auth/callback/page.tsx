'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** Destino del inicio de sesión de Microsoft: AuthProvider procesa la respuesta y vuelve a la página de origen. */
export default function AuthCallback() {
  const router = useRouter();
  useEffect(() => router.replace('/'), [router]);
  return null;
}
