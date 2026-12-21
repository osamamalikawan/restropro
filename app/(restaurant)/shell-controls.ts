"use client";
import { createContext, useContext } from "react";

/** Lets a page inside DashboardShell (the POS) show / hide the side bar and top bar. */
export type ShellControls = { topHidden: boolean; toggleTop: () => void; toggleSidebar: () => void };
export const ShellControlsContext = createContext<ShellControls | null>(null);
export const useShellControls = () => useContext(ShellControlsContext);
