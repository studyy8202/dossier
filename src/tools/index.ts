import type { Tool } from "../tool";
import { change } from "./change";
import { merge } from "./merge";
import { redact } from "./redact";
import { sign } from "./sign";
import { split } from "./split";
import { trim } from "./trim";

export const tools: Tool[] = [trim, redact, merge, split, sign, change];
