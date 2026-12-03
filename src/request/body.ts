export function releaseUnreadBody(response: Response | undefined): void {
  void response?.body?.cancel().catch(() => undefined)
}
