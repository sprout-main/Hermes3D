import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

import { useVoiceReplyPlayback } from "@/hooks/useVoiceReplyPlayback";
import { synthesizeVoiceReply } from "@/lib/voiceReply/provider";

describe("voice reply synthesis bypass", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("returns null without a network call when the API key is missing", async () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "");
    const fetchMock = vi.fn(async () => ({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(synthesizeVoiceReply({ text: "hello" })).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns null without a network call when the API key is blank", async () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "   ");
    const fetchMock = vi.fn(async () => ({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(synthesizeVoiceReply({ text: "hello" })).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("still synthesizes via ElevenLabs when a key is present", async () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "test-key");
    const response = {
      ok: true,
      headers: { get: () => "audio/mpeg" },
      text: async () => "",
    };
    const fetchMock = vi.fn(async () => response);
    vi.stubGlobal("fetch", fetchMock);

    await expect(synthesizeVoiceReply({ text: "hello" })).resolves.toBe(response);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>)["xi-api-key"]).toBe("test-key");
  });

  it("hook does not fetch when disabled (enqueue and preview)", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useVoiceReplyPlayback({ enabled: false }));

    act(() => {
      result.current.enqueue({ text: "hello" });
    });
    await act(async () => {
      await result.current.preview({ text: "hello" });
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("hook silently skips when the route reports synthesis unavailable (204)", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 204,
      blob: async () => new Blob([]),
      json: async () => null,
    }));
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useVoiceReplyPlayback({ enabled: true }));

    await act(async () => {
      result.current.enqueue({ text: "hello" });
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
