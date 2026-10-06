import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from './api';
import { useDisclosure } from './disclosure';
import { useMe } from './me';
import { Button, ErrorMessage } from './ui';

export function AccountMenu() {
  const { user, employeeId } = useMe();
  const { open, close, button, panel } = useDisclosure();
  const root = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const signOut = useMutation({
    mutationFn: () => api<void>('/api/app/auth/sign-out', { method: 'POST' }),
    onSuccess: () => {
      // Whoever uses this browser next must not find anything of this person, also not with
      // the Back button.
      queryClient.clear();
      return navigate('/sign-in', { replace: true });
    },
  });

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) close();
    };
    const events = ['pointerdown', 'focusin'];
    events.forEach((name) => document.addEventListener(name, closeOutside));
    return () => events.forEach((name) => document.removeEventListener(name, closeOutside));
  });

  return (
    <div ref={root} className="account">
      <button className="account__button" {...button}>
        <span className="account__initials" aria-hidden="true">
          {initials(user.displayName)}
        </span>
        <span className="account__name">{user.displayName}</span>
        <span className="visually-hidden">, your account</span>
      </button>
      <div className="account__panel" hidden={!open} {...panel}>
        <p className="account__who">
          <strong>{user.displayName}</strong>
          <span className="muted">{user.email}</span>
        </p>
        {employeeId && <Link to={`/people/${employeeId}`}>My profile</Link>}
        {signOut.isError && <ErrorMessage error={signOut.error} />}
        <Button variant="secondary" busy={signOut.isPending} onClick={() => signOut.mutate()}>
          Sign out
        </Button>
      </div>
    </div>
  );
}

function initials(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  const chosen = words.length > 1 ? [words[0]!, words.at(-1)!] : words;
  return chosen.map((word) => [...word][0]!.toUpperCase()).join('');
}
