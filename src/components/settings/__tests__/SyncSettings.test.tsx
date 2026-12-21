import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useSettingsStore } from '@/store/settingsStore';
import { SyncSettings } from '../SyncSettings';

/** The smallest element holding both the label and a control of the given role. */
function control(label: string, role: 'switch' | 'spinbutton') {
  let el: HTMLElement | null = screen.getByText(label);
  while (el && !within(el).queryByRole(role)) el = el.parentElement;
  return within(el as HTMLElement).getByRole(role);
}

afterEach(() => useSettingsStore.setState({ syncScopePowerBi: true }));

describe('SyncSettings', () => {
  it('turns the Power BI integration off and disables its interval', () => {
    useSettingsStore.setState({ syncScopePowerBi: true });
    render(<SyncSettings />);
    expect(control('Power BI refresh interval', 'spinbutton')).toBeEnabled();

    fireEvent.click(control('Power BI integration', 'switch'));

    expect(useSettingsStore.getState().syncScopePowerBi).toBe(false);
    expect(control('Power BI refresh interval', 'spinbutton')).toBeDisabled();
    expect(control('Full sync interval', 'spinbutton')).toBeEnabled();
  });
});
