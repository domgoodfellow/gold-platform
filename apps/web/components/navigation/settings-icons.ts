import { Banknote, Building2, CreditCard, Globe, History, KeyRound, LockKeyhole, Mail, Plug, Server, Settings2, ShieldCheck, SlidersHorizontal, UserRound, UsersRound } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export const SETTINGS_ICONS: Record<string, LucideIcon> = {
  'settings-profile': UserRound,
  'settings-security': ShieldCheck,
  'settings-display': SlidersHorizontal,
  'settings-general': Building2,
  'settings-payments': Banknote,
  'settings-domains': Globe,
  'settings-email': Mail,
  'settings-features': Settings2,
  'settings-members': UsersRound,
  'settings-roles': KeyRound,
  'settings-access-history': History,
  'settings-connections': Plug,
  'settings-mcp': Server,
  'settings-secrets': LockKeyhole,
  'settings-plan': CreditCard,
};
