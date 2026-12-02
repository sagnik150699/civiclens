import { redirect } from 'next/navigation';
import { LogOut } from 'lucide-react';

import { AdminDashboard } from '@/components/admin-dashboard';
import { Button } from '@/components/ui/button';
import { logout } from '@/lib/actions';
import { isStaffRequest } from '@/lib/auth';
import type { IssueReport } from '@/lib/data';
import { describeError } from '@/lib/errors';
import { countIssues, listIssues } from '@/lib/store';

// Rendered for each request and never stored: it shows the reports, and only
// to signed-in staff.
export const dynamic = 'force-dynamic';

type Loaded = { issues: IssueReport[]; total: number } | null;

async function loadReports(): Promise<Loaded> {
  try {
    const [issues, total] = await Promise.all([listIssues(), countIssues()]);
    return { issues, total };
  } catch (error) {
    console.error('The dashboard could not load the reports:', describeError(error));
    return null;
  }
}

export default async function AdminPage() {
  let isStaff = false;
  try {
    isStaff = await isStaffRequest();
  } catch (error) {
    console.error('The dashboard could not check the session:', describeError(error));
  }
  // redirect() works by throwing, so it stays outside the try block above.
  if (!isStaff) redirect('/login');

  const loaded = await loadReports();

  return (
    <div className="flex min-h-screen w-full flex-col bg-muted/40">
      <main className="flex flex-1 flex-col gap-4 p-4 md:gap-8 md:p-8">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4">
          <h1 className="text-3xl font-semibold font-headline">Admin Dashboard</h1>
          <form action={logout}>
            <Button type="submit" variant="outline" size="sm">
              <LogOut className="mr-2 h-4 w-4" />
              Log out
            </Button>
          </form>
        </div>
        {loaded ? (
          <AdminDashboard initialIssues={loaded.issues} totalIssues={loaded.total} />
        ) : (
          <p className="mx-auto w-full max-w-6xl text-muted-foreground">
            The reports could not be loaded right now. Please reload the page in a minute.
          </p>
        )}
      </main>
    </div>
  );
}
