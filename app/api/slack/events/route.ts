import { after, NextResponse } from "next/server";
import { MENU } from "@/lib/pizza";
import { isValidSlackRequest, postSlackMessage } from "@/lib/slack";

type SlackEvent = {
  type: string;
  subtype?: string;
  bot_id?: string;
  user?: string;
  channel: string;
  channel_type?: string;
  ts: string;
  thread_ts?: string;
};

type SlackPayload =
  | { type: "url_verification"; challenge: string }
  | { type: "event_callback"; event: SlackEvent };

export async function POST(request: Request) {
  const rawBody = await request.text();

  if (!isValidSlackRequest(rawBody, request.headers)) {
    return NextResponse.json({ error: "Invalid Slack signature" }, { status: 401 });
  }

  // Interactivity payloads (buttons, modals) are form-encoded. Only acknowledge them.
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return new NextResponse(null, { status: 200 });
  }

  const payload = JSON.parse(rawBody) as SlackPayload;

  if (payload.type === "url_verification") {
    return NextResponse.json({ challenge: payload.challenge });
  }

  // On a timeout retry, assume that the first request is still running, and do not
  // reply twice. If the first request died, this reply is lost.
  const isTimeoutRetry = request.headers.get("x-slack-retry-reason") === "http_timeout";

  if (payload.type === "event_callback" && !isTimeoutRetry && shouldReply(payload.event)) {
    // Slack needs an answer in 3 seconds, so send the message after the response.
    after(() => replyWithMenu(payload.event));
  }

  return new NextResponse(null, { status: 200 });
}

function shouldReply(event: SlackEvent): boolean {
  // Ignore bot messages (also our own) and edits, deletes, joins.
  if (event.bot_id || event.subtype) return false;

  return (
    event.type === "app_mention" ||
    (event.type === "message" && event.channel_type === "im")
  );
}

async function replyWithMenu(event: SlackEvent): Promise<void> {
  const menu = MENU.map((pizza) => `• ${pizza.name}: $${pizza.price}`).join("\n");
  const isDirectMessage = event.channel_type === "im";

  try {
    await postSlackMessage({
      channel: event.channel,
      thread_ts: event.thread_ts ?? (isDirectMessage ? undefined : event.ts),
      text: `Hi <@${event.user}>! Here is the menu at Sal's Pizza:\n${menu}`,
    });
  } catch (error) {
    console.error("Slack reply failed", error);
  }
}
