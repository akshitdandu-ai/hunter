import { Suspense } from 'react';
import { AppShell } from '@/components/shell/AppShell';
import { LoadingState } from '@/components/common/states';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <AppShell><Suspense fallback={<LoadingState />}>{children}</Suspense></AppShell>;
}
