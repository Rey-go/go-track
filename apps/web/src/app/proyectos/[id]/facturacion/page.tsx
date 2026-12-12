'use client';

import { use } from 'react';
import { ProjectView } from '@/components/project-view';

export default function ProjectBillingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <ProjectView id={id} initialTab="facturacion" />;
}
