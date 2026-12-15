import { TelegramClient } from "teleproto";
import { StringSession } from "teleproto/sessions";

export type Ask = (step: "phone" | "code" | "password" | "email" | "emailCode", error?: string) => Promise<string>;
export type Channel = { id: string; title: string; isPrivate: boolean };

export function createClient(apiId: number, apiHash: string, session: string) {
  return new TelegramClient(new StringSession(session), apiId, apiHash, { connectionRetries: 5 });
}

/** Same interactive flow as the old login.ts, with the prompts answered by the GUI. */
export async function login(client: TelegramClient, ask: Ask) {
  await client.connect();
  let lastError: string | undefined;
  let cancelled = false;
  const prompt = async (step: Parameters<Ask>[0]) => {
    const error = lastError;
    lastError = undefined;
    try {
      return await ask(step, error);
    } catch (e) {
      cancelled = true;
      throw e;
    }
  };
  await client.start({
    phoneNumber: () => prompt("phone"),
    phoneCode: () => prompt("code"),
    password: () => prompt("password"),
    emailAddress: () => prompt("email"),
    emailVerification: () => prompt("emailCode"),
    onError: async (error: Error) => {
      lastError = error.message;
      return cancelled; // true aborts the flow
    },
  });
}

export function sessionString(client: TelegramClient) {
  return (client.session as StringSession).save();
}

export async function accountName(client: TelegramClient) {
  const me = await client.getMe();
  return me.username ? `@${me.username}` : me.firstName ?? "Telegram account";
}

/** Channels this account can post to. Also fills the entity cache that getEntity() relies on. */
export async function listChannels(client: TelegramClient) {
  const found: (Channel & { entity: unknown })[] = [];
  for await (const dialog of client.iterDialogs({})) {
    const entity = dialog.entity as any;
    if (!dialog.isChannel || !dialog.id || !entity?.broadcast) continue;
    if (!entity.creator && !entity.adminRights?.postMessages) continue;
    found.push({
      id: dialog.id.toString(),
      title: dialog.title ?? "Untitled",
      isPrivate: !entity.username && !entity.usernames?.length,
      entity,
    });
  }
  return found;
}
