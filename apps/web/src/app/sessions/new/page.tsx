import { SessionWizard } from '@/components/sessions/SessionWizard';

export const metadata = { title: 'New session' };

export default function NewSessionPage() {
  return <SessionWizard mode="create" />;
}
