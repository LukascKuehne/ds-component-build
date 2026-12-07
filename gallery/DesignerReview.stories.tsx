import type { Meta, StoryObj } from '@storybook/react-vite';
import { DesignerReview } from './DesignerReview';

const meta = {
  title: 'Workflow/Designer Review',
  component: DesignerReview,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof DesignerReview>;
export default meta;
export const Review: StoryObj<typeof meta> = {};
