import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AccessibilityInfo } from 'react-native';

import { ConnectedDevicesSettings } from './ConnectedDevicesSettings.tsx';
import { SettingsScrollContext } from './settingsScroll.tsx';
import { clipboardWrites, failNextCopy } from '../test/expo-clipboard-stub.ts';
import { createApiClient } from '@vjt/api-client';

interface FakeDevice {
  id: string;
  name: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const SCANNER: FakeDevice = {
  id: 'dev-1',
  name: 'Desk Scanner',
  scopes: ['mining:write', 'mining:read'],
  createdAt: '2026-10-01T12:00:00Z',
  lastUsedAt: '2026-10-20T12:00:00Z',
};

const COMPANION: FakeDevice = {
  id: 'dev-2',
  name: 'MaruMori Companion',
  scopes: ['mining:read', 'mining:delete'],
  createdAt: '2026-10-05T12:00:00Z',
  lastUsedAt: null,
};

describe('mobile ConnectedDevicesSettings', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let devices: FakeDevice[];
  let writes: { method: string; path: string; body?: unknown }[];
  let failing: { list: boolean; post?: string; delete?: string };

  beforeEach(() => {
    devices = [];
    writes = [];
    failing = { list: false };
    clipboardWrites.length = 0;
    fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const request = new Request(input);
      const method = request.method.toUpperCase();
      const path = new URL(request.url).pathname;
      let body: unknown;
      if (request.body) {
        try {
          body = await request.clone().json();
        } catch {
          body = undefined;
        }
      }
      if (method !== 'GET') writes.push({ method, path, body });

      if (method === 'GET' && path === '/device-tokens') {
        if (failing.list) return jsonResponse({ code: 'internal', message: 'boom' }, 500);
        return jsonResponse(devices);
      }
      if (method === 'POST' && path === '/device-tokens') {
        if (failing.post) return jsonResponse({ code: 'invalid_device_token', message: failing.post }, 400);
        const input = body as { name: string; scopes: string[] };
        const made: FakeDevice = {
          id: `dev-${devices.length + 1}`,
          name: input.name,
          scopes: input.scopes,
          createdAt: '2026-11-02T12:00:00Z',
          lastUsedAt: null,
        };
        devices = [...devices, made];
        return jsonResponse({ token: `secret-${made.id}`, deviceToken: made }, 201);
      }
      const match = path.match(/^\/device-tokens\/([^/]+)$/);
      if (match && method === 'DELETE') {
        if (failing.delete) return jsonResponse({ code: 'internal', message: failing.delete }, 500);
        devices = devices.filter((d) => d.id !== match[1]);
        return new Response(null, { status: 204 });
      }
      return jsonResponse({ message: `stub: unexpected ${method} ${path}` }, 500);
    });
  });

  function renderApp() {
    const client = createApiClient({
      baseUrl: 'http://localhost',
      fetch: fetchMock as unknown as typeof fetch,
    });
    return render(<ConnectedDevicesSettings client={client} />);
  }

  it('lists each device with what it can do in plain words, its dates, and never when unused', async () => {
    devices = [SCANNER, COMPANION];
    renderApp();
    expect(await screen.findByText('Desk Scanner')).toBeTruthy();
    expect(screen.getByText('MaruMori Companion')).toBeTruthy();
    expect(screen.getByText('read text and save Mined Sentences')).toBeTruthy();
    expect(screen.getAllByText('see Mined Sentences')).toHaveLength(2);
    expect(screen.getByText('delete Mined Sentences')).toBeTruthy();
    expect(screen.getByText(/^Created: October [12], \d{2}:\d{2}$/)).toBeTruthy();
    expect(screen.getByText(/^Last used: October (19|20|21), \d{2}:\d{2}$/)).toBeTruthy();
    expect(screen.getByText('Last used: never')).toBeTruthy();
    expect(screen.queryByText(/mining:/)).toBeNull();
  });

  it('says so when there are no devices, and offers a Scanner named Scanner', async () => {
    renderApp();
    expect(await screen.findByText('No devices are connected yet. Add a Scanner below.')).toBeTruthy();
    expect((screen.getByLabelText('Device name') as HTMLInputElement).value).toBe('Scanner');
    expect(screen.getByRole('button', { name: 'Add Scanner' })).toBeTruthy();
  });

  it('adds a Scanner, shows the token once with how to use it, and forgets it when hidden', async () => {
    renderApp();
    await screen.findByRole('button', { name: 'Add Scanner' });
    fireEvent.change(screen.getByLabelText('Device name'), { target: { value: 'Living room' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Scanner' }));

    expect(await screen.findByText('secret-dev-1')).toBeTruthy();
    expect(writes).toEqual([
      { method: 'POST', path: '/device-tokens', body: { name: 'Living room', scopes: ['mining:write', 'mining:read'] } },
    ]);
    expect(screen.getByText('Token for Living room')).toBeTruthy();
    expect(screen.getByText('Copy this token now. You won’t see it again.')).toBeTruthy();
    expect(screen.getByText('Paste it into the Scanner’s settings.')).toBeTruthy();
    // The new device is already listed.
    expect(screen.getByRole('button', { name: 'Revoke Living room' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Hide the token' }));
    await waitFor(() => expect(screen.queryByText('secret-dev-1')).toBeNull());
    expect(document.body.textContent).not.toContain('secret-dev-1');
    expect(screen.getByRole('button', { name: 'Revoke Living room' })).toBeTruthy();
  });

  it('does not bring the token back after the screen is left and opened again', async () => {
    const first = renderApp();
    await screen.findByRole('button', { name: 'Add Scanner' });
    fireEvent.click(screen.getByRole('button', { name: 'Add Scanner' }));
    await screen.findByText('secret-dev-1');
    first.unmount();

    renderApp();
    await screen.findByRole('button', { name: 'Revoke Scanner' });
    expect(screen.queryByText('secret-dev-1')).toBeNull();
  });

  it('will not add a device without a name', async () => {
    renderApp();
    await screen.findByRole('button', { name: 'Add Scanner' });
    fireEvent.change(screen.getByLabelText('Device name'), { target: { value: '   ' } });
    const button = screen.getByRole('button', { name: 'Add Scanner' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);
    expect(writes).toEqual([]);
  });

  it('copies the token to the clipboard and says so', async () => {
    renderApp();
    await screen.findByRole('button', { name: 'Add Scanner' });
    fireEvent.click(screen.getByRole('button', { name: 'Add Scanner' }));
    await screen.findByText('secret-dev-1');

    fireEvent.click(screen.getByRole('button', { name: 'Copy token' }));
    expect(await screen.findByText('Copied.')).toBeTruthy();
    expect(clipboardWrites).toEqual(['secret-dev-1']);
  });

  it('scrolls the new token into view and announces it for a screen reader', async () => {
    const scrollToTop = vi.fn();
    const announce = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
    const client = createApiClient({ baseUrl: 'http://localhost', fetch: fetchMock as unknown as typeof fetch });
    render(
      <SettingsScrollContext.Provider value={{ scrollToTop }}>
        <ConnectedDevicesSettings client={client} />
      </SettingsScrollContext.Provider>,
    );
    await screen.findByRole('button', { name: 'Add Scanner' });
    expect(scrollToTop).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Device name'), { target: { value: 'Living room' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Scanner' }));
    await screen.findByText('secret-dev-1');
    expect(scrollToTop).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith('Token for Living room');
    announce.mockRestore();
  });

  it("starts a second token's panel afresh: not copied yet", async () => {
    renderApp();
    await screen.findByRole('button', { name: 'Add Scanner' });
    fireEvent.click(screen.getByRole('button', { name: 'Add Scanner' }));
    await screen.findByText('secret-dev-1');
    fireEvent.click(screen.getByRole('button', { name: 'Copy token' }));
    await screen.findByText('Copied.');

    fireEvent.click(screen.getByRole('button', { name: 'Add Scanner' }));
    await screen.findByText('secret-dev-2');
    expect(screen.queryByText('Copied.')).toBeNull();
  });

  it('tells the Learner to copy by hand when the clipboard refuses, and keeps the token on screen', async () => {
    renderApp();
    await screen.findByRole('button', { name: 'Add Scanner' });
    fireEvent.click(screen.getByRole('button', { name: 'Add Scanner' }));
    await screen.findByText('secret-dev-1');

    failNextCopy();
    fireEvent.click(screen.getByRole('button', { name: 'Copy token' }));
    expect(await screen.findByText('Could not copy. Select the token and copy it by hand.')).toBeTruthy();
    expect(screen.getByText('secret-dev-1')).toBeTruthy();
  });

  it("shows the server's reason when the device cannot be added, and no token", async () => {
    renderApp();
    await screen.findByRole('button', { name: 'Add Scanner' });
    failing.post = 'name and scopes are required';
    fireEvent.click(screen.getByRole('button', { name: 'Add Scanner' }));
    expect(await screen.findByText('name and scopes are required')).toBeTruthy();
    expect(screen.queryByText(/secret-/)).toBeNull();
  });

  it('revokes only after a confirmation that says the device stops at once', async () => {
    devices = [SCANNER, COMPANION];
    renderApp();
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke Desk Scanner' }));
    expect(screen.getByText('Desk Scanner will stop working at once. This cannot be undone.')).toBeTruthy();
    expect(writes).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'Confirm revoke' }));
    await waitFor(() => expect(writes).toEqual([{ method: 'DELETE', path: '/device-tokens/dev-1', body: undefined }]));
    expect(await screen.findByText('Desk Scanner revoked.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Revoke Desk Scanner' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Revoke MaruMori Companion' })).toBeTruthy();
  });

  it('keeps the device when the Learner changes their mind', async () => {
    devices = [SCANNER];
    renderApp();
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke Desk Scanner' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.getByRole('button', { name: 'Revoke Desk Scanner' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Confirm revoke' })).toBeNull();
    expect(writes).toEqual([]);
  });

  it('shows why a revoke failed and keeps the device listed', async () => {
    devices = [SCANNER];
    renderApp();
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke Desk Scanner' }));
    failing.delete = 'database is locked';
    fireEvent.click(screen.getByRole('button', { name: 'Confirm revoke' }));
    expect(await screen.findByText('database is locked')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Revoke Desk Scanner' })).toBeTruthy();
  });

  it('can retry when the list does not load', async () => {
    devices = [SCANNER];
    failing.list = true;
    renderApp();
    expect(await screen.findByText(/Cannot load your devices: boom/)).toBeTruthy();
    failing.list = false;
    fireEvent.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(await screen.findByText('Desk Scanner')).toBeTruthy();
  });
});
