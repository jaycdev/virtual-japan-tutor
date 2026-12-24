import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ReadingSettingsSection } from './ReadingSettingsSection.tsx';
import { createApiClient } from '@vjt/api-client';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('mobile ReadingSettingsSection', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let settings: { blurTranslation: boolean; lookupHoldMs: number; speechVoice: string };
  let writes: { method: string; url: string; body?: unknown }[];

  beforeEach(() => {
    settings = { blurTranslation: true, lookupHoldMs: 800, speechVoice: 'alloy' };
    writes = [];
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
      writes.push({ method, url: request.url as string, body });

      if (method === 'GET' && path === '/reading-settings') return jsonResponse(settings);
      if (method === 'PUT' && path === '/reading-settings') {
        settings = { ...settings, ...(body as typeof settings) };
        return jsonResponse(settings);
      }
      return jsonResponse({ message: `stub: unexpected ${method} ${path}` }, 500);
    });
  });

  function renderApp() {
    const client = createApiClient({
      baseUrl: 'http://localhost',
      fetch: fetchMock as unknown as typeof fetch,
    });
    return render(<ReadingSettingsSection client={client} />);
  }

  async function waitForLoaded() {
    await waitFor(() => {
      expect(screen.getByLabelText('Read Aloud voice')).toBeTruthy();
    });
  }

  it('saves the blur toggle on its own, and announces it', async () => {
    renderApp();
    await waitForLoaded();

    fireEvent.click(screen.getByRole('switch'));

    await waitFor(() => {
      const put = writes.find((w) => w.method === 'PUT');
      expect(put?.url).toContain('/reading-settings');
      expect(put?.body).toEqual({ blurTranslation: false });
    });
    expect(await screen.findByText('Saved.')).toBeTruthy();
  });

  it("shows the server's message when the blur toggle fails to save", async () => {
    renderApp();
    await waitForLoaded();
    fetchMock.mockImplementationOnce(async () =>
      jsonResponse({ code: 'internal', message: 'The database is read-only.' }, 500),
    );

    fireEvent.click(screen.getByRole('switch'));

    expect(await screen.findByText(/The database is read-only\./)).toBeTruthy();
  });

  it('shows the stored Read Aloud voice and saves a new one', async () => {
    renderApp();
    await waitForLoaded();

    const field = screen.getByLabelText('Read Aloud voice') as HTMLInputElement;
    expect(field.value).toBe('alloy');
    const save = screen.getByRole('button', { name: 'Save voice' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true); // nothing changed yet

    fireEvent.change(field, { target: { value: ' jf_alpha ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save voice' }));

    await waitFor(() => {
      const put = writes.find((w) => w.method === 'PUT');
      expect((put?.body as { speechVoice: string }).speechVoice).toBe('jf_alpha');
    });
    await waitFor(() => {
      expect((screen.getByLabelText('Read Aloud voice') as HTMLInputElement).value).toBe('jf_alpha');
    });
    expect(screen.getByText('Saved.')).toBeTruthy();
  });

  it('does not save an empty voice', async () => {
    renderApp();
    await waitForLoaded();

    fireEvent.change(screen.getByLabelText('Read Aloud voice'), { target: { value: '   ' } });
    const save = screen.getByRole('button', { name: 'Save voice' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(writes.some((w) => w.method === 'PUT')).toBe(false);
  });
});
