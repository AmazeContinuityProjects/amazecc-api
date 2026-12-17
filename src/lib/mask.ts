import { hash } from "./generator";

export function maskUserID(userID: string): string {
  return hash(`mask:user:${userID.trim().toUpperCase()}`).substring(0, 16);
}

export function maskIP(ipAddress: string): string {
  return hash(`mask:ip:${ipAddress.trim()}`).substring(0, 32);
}
