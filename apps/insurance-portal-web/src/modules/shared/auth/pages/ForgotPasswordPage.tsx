import { PageHeader } from '@/components/shared/PageHeader';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation } from '@tanstack/react-query';
import { ShieldCheck, Mail } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from '@/components/ui/card';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { authApi } from '@/modules/shared/auth/api/auth';
import { APP_NAME } from '@/modules/shared/config';

const schema = z.object({ email: z.string().email() });
type FormData = z.infer<typeof schema>;

export function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const form = useForm<FormData>({ resolver: zodResolver(schema) });

  const mutation = useMutation({
    mutationFn: (d: FormData) => authApi.forgotPassword(d.email),
    onSuccess: () => setSent(true),
  });

  if (sent) {
    return (
      <div className="vz-auth">
        <Card className="w-full max-w-md text-center">
          <CardContent className="pt-8 pb-8 space-y-4">
            <Mail className="h-16 w-16 text-blue-500 mx-auto" />
            <PageHeader title="Check your email" className="mb-0" />
            <p className="text-slate-500 text-sm">
              If an account exists for that email, we've sent password reset
              instructions.
            </p>
            <Link to="/login" className="text-blue-600 hover:underline text-sm">
              Back to sign in
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="vz-auth">
      <div className="w-full max-w-md">
        <div className="vz-auth-brand">
          <span className="vz-auth-logo">
            <ShieldCheck className="h-6 w-6" />
          </span>
          <span className="text-2xl font-bold text-white">{APP_NAME}</span>
        </div>
        <Card>
          <CardHeader>
            <PageHeader title="Reset your password" className="mb-0" />
            <CardDescription>
              Enter your email and we'll send you a reset link
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Form {...form}>
              <form
                onSubmit={form.handleSubmit((d) => mutation.mutate(d))}
                className="space-y-4"
              >
                <FormField
                  control={form.control}
                  name="email"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Email</FormLabel>
                      <FormControl>
                        <Input
                          type="email"
                          placeholder="you@example.com"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <Button
                  type="submit"
                  className="w-full"
                  disabled={mutation.isPending}
                >
                  {mutation.isPending ? 'Sending...' : 'Send reset link'}
                </Button>
                <div className="text-center">
                  <Link
                    to="/login"
                    className="text-sm text-slate-500 hover:underline"
                  >
                    Back to sign in
                  </Link>
                </div>
              </form>
            </Form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
