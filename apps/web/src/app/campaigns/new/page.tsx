import { CampaignWizard } from '@/components/campaigns/CampaignWizard';

export const metadata = { title: 'New campaign' };

export default function NewCampaignPage() {
  return <CampaignWizard mode="create" />;
}
