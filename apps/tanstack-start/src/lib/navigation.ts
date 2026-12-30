import type { LucideIcon } from "lucide-react";
import {
  Hammer,
  Home,
  Package,
  Shirt,
  ShoppingCart,
  Sparkles,
  TrendingUp,
  User,
  Wand2,
} from "lucide-react";

export type NavAccess = "public" | "member" | "admin";

export type NavPath =
  | "/"
  | "/craft"
  | "/item"
  | "/trade-packs"
  | "/costume-planner"
  | "/simulator"
  | "/regrade"
  | "/shoplists"
  | "/profile";

export interface NavItem {
  to: NavPath;
  label: string;
  access: NavAccess;
  icon: LucideIcon;
  /** Second key of the "G then …" go-to sequence. */
  goKey: string;
  group: "workspace" | "tools" | "admin" | "account";
  keywords?: string[];
}

export const NAV_ITEMS: readonly NavItem[] = [
  {
    to: "/",
    label: "Home",
    access: "public",
    icon: Home,
    goKey: "h",
    group: "workspace",
    keywords: ["dashboard", "start"],
  },
  {
    to: "/craft",
    label: "Craft",
    access: "member",
    icon: Hammer,
    goKey: "c",
    group: "tools",
    keywords: ["recipe", "materials"],
  },
  {
    to: "/item",
    label: "Items",
    access: "member",
    icon: Package,
    goKey: "i",
    group: "tools",
    keywords: ["prices", "history", "market"],
  },
  {
    to: "/trade-packs",
    label: "Trade Packs",
    access: "member",
    icon: TrendingUp,
    goKey: "t",
    group: "tools",
    keywords: ["larder", "commerce"],
  },
  {
    to: "/costume-planner",
    label: "Costume Planner",
    access: "member",
    icon: Shirt,
    goKey: "p",
    group: "tools",
    keywords: ["undergarment", "reroll"],
  },
  {
    to: "/shoplists",
    label: "Shopping Lists",
    access: "member",
    icon: ShoppingCart,
    goKey: "l",
    group: "tools",
    keywords: ["shoplist", "materials"],
  },
  {
    to: "/simulator",
    label: "Simulator",
    access: "admin",
    icon: Sparkles,
    goKey: "s",
    group: "admin",
    keywords: ["profit", "wisp", "margin"],
  },
  {
    to: "/regrade",
    label: "Regrade",
    access: "admin",
    icon: Wand2,
    goKey: "r",
    group: "admin",
    keywords: ["grade", "upgrade"],
  },
  {
    to: "/profile",
    label: "Profile",
    access: "member",
    icon: User,
    goKey: "u",
    group: "account",
    keywords: ["settings", "proficiency", "overrides"],
  },
];

export interface ViewerAccess {
  canAccessMember?: boolean;
  canAccessAdmin?: boolean;
}

export function canSeeNavItem(item: NavItem, viewer: ViewerAccess | undefined) {
  if (item.access === "public") return true;
  if (item.access === "admin") return viewer?.canAccessAdmin ?? false;
  return viewer?.canAccessMember ?? false;
}

export function isNavItemActive(item: NavItem, pathname: string) {
  if (item.to === "/") return pathname === "/";
  return pathname === item.to || pathname.startsWith(`${item.to}/`);
}
