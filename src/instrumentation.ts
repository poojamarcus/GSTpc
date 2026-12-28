import type { Instrumentation } from "next";
import { reportError } from "./server/report-error";

/** Every error a page, download or action did not handle itself. */
export const onRequestError: Instrumentation.onRequestError = (e, _request, context) => reportError(e, context.routeType, context.routePath);
