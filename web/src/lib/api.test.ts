import { expect, test } from "bun:test";

import { responseMessage } from "@/lib/api";

test("every failed response gets a readable message", () => {
  const json = "application/json";
  expect(responseMessage(409, json, { message: "Already added" })).toBe(
    "Already added",
  );
  expect(
    responseMessage(422, "text/plain; charset=utf-8", "missing field `name`"),
  ).toBe("missing field `name`");
  expect(responseMessage(413, "text/html", "<html></html>")).toBe(
    "This is too large for the server, or a proxy in front of it (HTTP 413)",
  );
  expect(responseMessage(400, null, null)).toBe(
    "The server rejected the request (HTTP 400)",
  );
});
