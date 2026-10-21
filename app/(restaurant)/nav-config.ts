import {
  type LucideIcon,
  LayoutDashboard,
  ShoppingCart,
  Ticket,
  TrendingUp,
  Users,
  Box,
  UtensilsCrossed,
  Layers,
  ClipboardList,
  Truck,
  User,
  KeyRound,
  DollarSign,
  CreditCard,
  MapPin,
  Settings,
  ShieldCheck,
  Bell,
  Bike,
} from "lucide-react";

export type Role = string;

/** Sidebar nav modules, ordered/grouped exactly like the prototype's #sidebar. `perm` is the
 *  permission-module key that gates visibility (see ROLE_MODULES below) — matches the
 *  prototype's `data-perm` attribute 1:1, including the two views that intentionally reuse
 *  another module's permission (Ticket Rail rides on "pos", Unpaid Orders and Payment
 *  Methods ride on "sales" and "settings" respectively). */
export type NavItem = { href: string; label: string; icon: LucideIcon; perm: string };
export type NavGroup = { label: string; items: NavItem[] };

export const NAV_GROUPS: NavGroup[] = [
  {
    label: "Operate",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, perm: "dashboard" },
      { href: "/pos", label: "Point of Sale", icon: ShoppingCart, perm: "pos" },
      { href: "/ticket-rail", label: "Ticket Rail", icon: Ticket, perm: "pos" },
      { href: "/sales", label: "Sales", icon: TrendingUp, perm: "sales" },
      { href: "/delivery-riders", label: "Delivery Riders", icon: Bike, perm: "sales" },
    ],
  },
  {
    label: "Manage",
    items: [
      { href: "/customers", label: "Customers", icon: Users, perm: "customers" },
      { href: "/products", label: "Products", icon: Box, perm: "products" },
      { href: "/menu", label: "Menu", icon: UtensilsCrossed, perm: "menu" },
      { href: "/inventory", label: "Inventory", icon: Layers, perm: "inventory" },
      { href: "/recipes-production", label: "Recipes & Production", icon: ClipboardList, perm: "recipes" },
      { href: "/suppliers", label: "Suppliers", icon: Truck, perm: "suppliers" },
      { href: "/employees", label: "Employees", icon: User, perm: "employees" },
      // { href: "/users", label: "Users", icon: KeyRound, perm: "employees" },
      { href: "/accounts", label: "Accounts", icon: DollarSign, perm: "accounts" },
      { href: "/expenses", label: "Expenses", icon: CreditCard, perm: "expenses" },
    ],
  },
  // {
  //   label: "Configure",
  //   items: [
  //     { href: "/tables-delivery", label: "Tables & Delivery", icon: MapPin, perm: "tables" },
  //     { href: "/settings#payment-methods", label: "Payment Methods", icon: CreditCard, perm: "settings" },
  //   ],
  // },
  {
    label: "System",
    items: [
      { href: "/notifications", label: "Notifications", icon: Bell, perm: "Notifications"},
      { href: "/settings", label: "Settings", icon: Settings, perm: "settings" },
      { href: "/permissions", label: "Users & Permissions", icon: ShieldCheck, perm: "admin" },
    ],
  },
];

/**
 * View access is now per-tenant and editable (Users & Permissions page) — see
 * lib/permissions.ts, which owns the defaults and the DB read/write. This file only keeps
 * the static bits (labels, icons, routes, titles) plus a small pure helper for checking a
 * resolved module-access map, since that's still needed in three places (Sidebar filtering,
 * page-level guards, and the topbar) and shouldn't be reimplemented three times.
 */
export function canAccess(role: string, modulePerms: Record<string, boolean> | undefined, perm: string): boolean {
  if (role === "admin") return true;
  return !!modulePerms?.[perm];
}

/** Per-page title + subtitle for the topbar, matching the prototype's RESTAURANT_VIEW_META
 *  (scripts/app.js) — keyed by the dashboard sub-path (matched by longest-prefix in
 *  getPageMeta below, so nested/profile routes still resolve to their parent section). */
export const VIEW_META: Record<string, { title: string; subtitle: string }> = {
  "/dashboard": { title: "Dashboard", subtitle: "Live overview of today's service" },
  "/ticket-rail": { title: "Ticket Rail", subtitle: "Kanban view of every active and held ticket" },
  "/sales": { title: "Sales", subtitle: "Full order history across all channels" },
  "/customers": { title: "Customers", subtitle: "Every guest who has ordered with you" },
  "/products": { title: "Products", subtitle: "Cost & selling price for every menu item — admin only" },
  "/menu": { title: "Menu", subtitle: "Categories and product cards shown in POS" },
  "/inventory": { title: "Inventory", subtitle: "Ingredients and packaging on hand" },
  "/recipes-production": { title: "Recipes & Production", subtitle: "Recipe engine and self-made item production" },
  "/suppliers": { title: "Suppliers", subtitle: "Vendors supplying stock and ingredients" },
  "/employees": { title: "Employees", subtitle: "Staff directory, roles & shift assignment" },
  // "/users": { title: "Users", subtitle: "Grant or revoke login access for employees, linked one-to-one" },
  "/delivery-riders": { title: "Delivery Riders", subtitle: "Orders each rider delivered and the money they hand in" },
  "/accounts": { title: "Accounts", subtitle: "Income & expense ledger" },
  "/expenses": { title: "Expenses", subtitle: "Regular and recurring restaurant expenses" },
  "/tables-delivery": { title: "Tables & Delivery", subtitle: "Dine-in tables and delivery coverage areas" },
  "/settings": { title: "Settings", subtitle: "Restaurant profile & printer configuration" },
  "/permissions": { title: "Users & Permissions", subtitle: "Roles, permission matrix & shift timing" },
};

/** Longest-prefix match so a nested/profile route (e.g. /customers/[id]) still
 *  picks up its section's title instead of falling back to the bare Dashboard default. */
export function getPageMeta(pathname: string): { title: string; subtitle: string } {
  let best: { title: string; subtitle: string } | null = null;
  let bestLen = -1;
  for (const [prefix, meta] of Object.entries(VIEW_META)) {
    if ((pathname === prefix || pathname.startsWith(prefix + "/")) && prefix.length > bestLen) {
      best = meta;
      bestLen = prefix.length;
    }
  }
  return best ?? VIEW_META["/dashboard"];
}
