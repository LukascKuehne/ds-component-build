import type { Meta, StoryObj } from '@storybook/react-vite';

// Only used by the skill's own browser tests. Install it with `ds-component-build install --with-tests`.
const meta = {
  title: 'Component Journey Fixture/Button',
  parameters: { layout: 'centered' },
} satisfies Meta;
export default meta;

export const Primary: StoryObj = {
  render: () => <button type="button">Primary</button>,
};

export const PillButton: StoryObj = {
  render: () => (
    <div style={{ display: 'flex', gap: 8 }}>
      <button type="button" style={{ borderRadius: 999, padding: '8px 16px' }}>Pill</button>
      <button type="button" style={{ borderRadius: 999, padding: '8px 16px' }}>Pill</button>
    </div>
  ),
};
