import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useSettingsStore } from '@/store/settingsStore';
import { RefreshButton } from '../RefreshButton';

afterEach(() => useSettingsStore.setState({ syncScopePowerBi: true }));

describe('RefreshButton', () => {
  it.each([[true, false], [false, true]])('with Power BI on: %s, is disabled: %s', (on, disabled) => {
    useSettingsStore.setState({ syncScopePowerBi: on });
    render(<RefreshButton />);
    expect(screen.getByRole('button', { name: 'Refresh' })).toHaveProperty('disabled', disabled);
  });
});
