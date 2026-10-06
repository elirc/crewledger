import { SSO_PATH } from './sso.service';

const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** Stands in for a company's identity provider in development and in tests. */
export const mockProviderPage = (page: { issuer: string; state: string; email: string }) =>
  `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width">
    <title>Mock identity provider</title>
  </head>
  <body>
    <main>
      <h1>Mock identity provider</h1>
      <p>This page plays the part of <strong>${escape(page.issuer)}</strong>. It asks for no
        password and exists only in development.</p>
      <form method="post" action="${SSO_PATH}/callback">
        <input type="hidden" name="state" value="${escape(page.state)}">
        <label for="email">Sign in as</label>
        <input id="email" name="email" type="email" required value="${escape(page.email)}">
        <button type="submit">Continue</button>
      </form>
    </main>
  </body>
</html>
`;
