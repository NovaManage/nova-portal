import LoginForm from './LoginForm';

/* A server page only so the tab can say where you are; the form itself runs in the browser. */
export const metadata = { title: 'Sign in\u00a0· Nova' };

export default function Login() {
  return <LoginForm />;
}
