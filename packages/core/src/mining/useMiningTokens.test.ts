import { renderHook, waitFor } from "@testing-library/react";
import { createApiClient, type MiningSentence } from "@vjt/api-client";
import { createElement, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { InterfaceLanguageProvider } from "../i18n/context.ts";
import { useMiningTokens } from "./useMiningTokens.ts";

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const split = (text: string): MiningSentence => ({
  ja: text,
  tokens: [{ surface: text, start: 0, end: Array.from(text).length, tag: "unknown", showFurigana: false, entSeq: 7 }],
  phrases: [],
});

function server(answer: (text: string) => Response = (text) => json(200, split(text))) {
  const asked: string[] = [];
  const client = createApiClient({
    baseUrl: "http://api.test",
    fetch: async (req) => {
      const { text } = (await req.json()) as { text: string };
      asked.push(text);
      return answer(text);
    },
  });
  return { client, asked };
}

const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(InterfaceLanguageProvider, { language: "en", setLanguage: () => undefined, children });

describe("useMiningTokens", () => {
  it("has nothing to say about an empty text and does not ask", async () => {
    const { client, asked } = server();
    const { result } = renderHook(() => useMiningTokens(client, "   ", 5), { wrapper });
    expect(result.current).toEqual({ status: "idle" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(asked).toEqual([]);
  });

  it("asks for the trimmed text at once the first time, then reads the words", async () => {
    const { client, asked } = server();
    const { result } = renderHook(() => useMiningTokens(client, " 学校に行く ", 5000), { wrapper });
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(asked).toEqual(["学校に行く"]);
    expect(result.current).toMatchObject({ status: "ready", sentence: { ja: "学校に行く" } });
  });

  it("waits for the typing to rest before asking again, and only asks for the last text", async () => {
    const { client, asked } = server();
    const { result, rerender } = renderHook(({ text }) => useMiningTokens(client, text, 30), {
      wrapper,
      initialProps: { text: "学校" },
    });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    rerender({ text: "学校に" });
    rerender({ text: "学校に行" });
    rerender({ text: "学校に行く" });
    // The words on offer never belong to older text: it reads as loading meanwhile.
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current).toMatchObject({ status: "ready", sentence: { ja: "学校に行く" } }));
    expect(asked).toEqual(["学校", "学校に行く"]);
  });

  it("holds a failure in the Interface Language's words and recovers on new text", async () => {
    const { client } = server((text) =>
      text === "長すぎる" ? json(400, { code: "invalid_text", message: "text must be 1 to 200 characters" }) : json(200, split(text)),
    );
    const { result, rerender } = renderHook(({ text }) => useMiningTokens(client, text, 5), {
      wrapper,
      initialProps: { text: "長すぎる" },
    });
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current).toEqual({ status: "error", message: "text must be 1 to 200 characters" });
    rerender({ text: "短い" });
    await waitFor(() => expect(result.current.status).toBe("ready"));
  });
});
