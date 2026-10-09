import type { SignIn } from '@crewledger/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { api } from '../shared/api';
import { Field, Form, textOf } from '../shared/form';
import { meQuery } from '../shared/me';
import { safeNext } from '../shared/next';
import { Button, PageHeader } from '../shared/ui';
import { ssoRefusal, startSso } from './sso';

export function SignInPage() {
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const refused = params.get('sso');
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const me = useQuery(meQuery);
  const signIn = useMutation({
    mutationFn: (body: SignIn) => api<void>('/api/app/auth/sign-in', { method: 'POST', body }),
    onSuccess: () => {
      // Otherwise the next page still thinks that nobody is signed in.
      queryClient.clear();
      return navigate(next, { replace: true });
    },
  });
  const sso = useMutation({ mutationFn: startSso });
  if (me.isSuccess) return <Navigate to={next} replace />;

  return (
    <main className="sign-in">
      <p className="brand">Crewledger</p>
      <PageHeader title="Sign in" />
      {refused !== null && signIn.isIdle && sso.isIdle && (
        <div className="alert" role="alert">
          <p>{ssoRefusal(refused)}</p>
        </div>
      )}
      <Form
        error={signIn.error ?? sso.error}
        onSubmit={(values) => {
          sso.reset();
          signIn.mutate({ email: textOf(values, 'email'), password: textOf(values, 'password') });
        }}
      >
        <Field label="Work email" name="email" type="email" autoComplete="username" />
        <Field label="Password" name="password" type="password" autoComplete="current-password" />
        <Button type="submit" busy={signIn.isPending}>
          Sign in
        </Button>
        <p className="sign-in__or">or</p>
        <Button
          variant="secondary"
          busy={sso.isPending}
          onClick={(event) => {
            signIn.reset();
            sso.mutate(textOf(new FormData(event.currentTarget.form!), 'email'));
          }}
        >
          Use company SSO
        </Button>
      </Form>
    </main>
  );
}
