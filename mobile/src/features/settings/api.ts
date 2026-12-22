/**
 * The Settings calls (handoff 09, backend/schema.yml): notification rules (§5),
 * and changing the password, exporting and deleting the account (§6).
 *
 * Kept in this folder so we don't edit src/api; the types come straight from
 * the generated schema, so a contract change is a compile error here.
 */
import { request } from '@/api/client';
import type { components } from '@/api/contract';
import type { TokenPair } from '@/api/types';

// Every field, as the server sends it. reminder_time is "HH:MM:SS".
export type NotificationRules = components['schemas']['NotificationRule'];

// Any subset: the screen saves one row at a time.
export type NotificationRulesPatch =
  components['schemas']['PatchedNotificationRuleUpdateRequest'];

export function getNotificationRules(): Promise<NotificationRules> {
  return request<NotificationRules>('/me/notification-rules');
}

export function updateNotificationRules(
  patch: NotificationRulesPatch,
): Promise<NotificationRules> {
  return request<NotificationRules>('/me/notification-rules', {
    method: 'PATCH',
    body: patch,
  });
}

// Every session ends, this one included; the answer is this phone's new pair.
export type PasswordChange = components['schemas']['PasswordChangeRequest'];

export function changePassword(body: PasswordChange): Promise<TokenPair> {
  return request<TokenPair>('/me/password', { method: 'POST', body });
}

export type ExportType = 'csv' | 'json';
export type AccountExport = components['schemas']['Export'];

export function exportAccount(type: ExportType): Promise<AccountExport> {
  return request<AccountExport>('/me/export', { query: { type } });
}

// For good: there is no undo and no grace period.
export function deleteAccount(password: string): Promise<void> {
  return request<void>('/me/delete', { method: 'POST', body: { password } });
}
