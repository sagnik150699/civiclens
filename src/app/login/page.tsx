'use client';

import { useActionState, useEffect, useState, useTransition, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { login } from '@/lib/actions';
import { TURNSTILE_FIELD, humanToken } from '@/lib/turnstile-client';
import { MapPinned } from 'lucide-react';
import Link from 'next/link';
import { useToast } from '@/hooks/use-toast';

export default function LoginPage() {
  const { toast } = useToast();
  const [state, formAction, isSigningIn] = useActionState(login, undefined);
  const [isChecking, setIsChecking] = useState(false);
  const [, startTransition] = useTransition();
  const busy = isChecking || isSigningIn;

  useEffect(() => {
    if (state?.success === false && state.message) {
      toast({
        title: 'Login Failed',
        description: state.message,
        variant: 'destructive',
      });
    }
  }, [state, toast]);

  // Signing in: run the quick human check, then hand the form to the server.
  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;

    const formData = new FormData(event.currentTarget);
    setIsChecking(true);
    try {
      const token = await humanToken('login');
      if (token === null) {
        toast({
          title: 'Login Failed',
          description: 'The quick human check did not complete. Please try again.',
          variant: 'destructive',
        });
        return;
      }
      if (token) formData.set(TURNSTILE_FIELD, token);
      startTransition(() => formAction(formData));
    } finally {
      setIsChecking(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/40">
      <div className="w-full max-w-md">
        <Card>
          <CardHeader className="text-center">
            <Link href="/" className="mb-4 flex items-center justify-center" prefetch={false}>
              <MapPinned className="h-8 w-8 text-primary" />
            </Link>
            <CardTitle className="text-2xl font-bold font-headline">Admin Login</CardTitle>
            <CardDescription>Enter your credentials to access the dashboard.</CardDescription>
          </CardHeader>
          <CardContent>
            <form action={formAction} onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="username">Username</Label>
                <Input
                  id="username"
                  name="username"
                  type="text"
                  autoComplete="username"
                  maxLength={256}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="password">Password</Label>
                <Input
                  id="password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  placeholder="Your admin password"
                  maxLength={256}
                  required
                />
              </div>
              <Button type="submit" className="w-full" disabled={busy}>
                {busy ? 'Logging in...' : 'Login'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
