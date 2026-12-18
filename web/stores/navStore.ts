/**
 * Navigation state for the left-hand input panel.
 *
 * Lets other parts of the app (e.g. the input chips in a component breakdown)
 * open the right tab / sub-tab and focus a specific input field.
 */

import { create } from 'zustand';
import { useInputStore } from '@/stores/inputStore';
import type { BondType, EquityRegion, FocusTarget, InputTab, MacroRegion } from '@/lib/types';

/** DOM id (data-field attribute) of the input a target points at. */
export function fieldIdFor(target: FocusTarget): string {
  switch (target.tab) {
    case 'macro':
      return `macro.${target.region}.${target.field}`;
    case 'bonds':
      return `bonds.${target.bondType}.${target.field}`;
    case 'equity':
      return `equity.${target.region}.${target.field}`;
    case 'alt':
      return `alt.${target.field}`;
  }
}

interface NavState {
  activeTab: InputTab;
  macroRegion: MacroRegion;
  bondType: BondType;
  equityRegion: EquityRegion;
  /** Set by focusField; consumed by FieldFocusController */
  focusRequest: { fieldId: string; nonce: number } | null;

  setActiveTab: (tab: InputTab) => void;
  setMacroRegion: (region: MacroRegion) => void;
  setBondType: (type: BondType) => void;
  setEquityRegion: (region: EquityRegion) => void;
  /**
   * Open the tab / sub-tab holding the field and ask for it to be focused.
   * Returns true if Advanced Mode had to be switched on to reveal the field.
   */
  focusField: (target: FocusTarget) => boolean;
  clearFocusRequest: () => void;
}

export const useNavStore = create<NavState>((set) => ({
  activeTab: 'macro',
  macroRegion: 'us',
  bondType: 'global',
  equityRegion: 'us',
  focusRequest: null,

  setActiveTab: (tab) => set({ activeTab: tab }),
  setMacroRegion: (region) => set({ macroRegion: region }),
  setBondType: (type) => set({ bondType: type }),
  setEquityRegion: (region) => set({ equityRegion: region }),

  focusField: (target) => {
    let enabledAdvanced = false;
    if (target.advanced && !useInputStore.getState().advancedMode) {
      useInputStore.getState().setAdvancedMode(true);
      enabledAdvanced = true;
    }

    set((state) => ({
      activeTab: target.tab,
      macroRegion: target.tab === 'macro' ? target.region : state.macroRegion,
      bondType: target.tab === 'bonds' ? target.bondType : state.bondType,
      equityRegion: target.tab === 'equity' ? target.region : state.equityRegion,
      focusRequest: { fieldId: fieldIdFor(target), nonce: (state.focusRequest?.nonce ?? 0) + 1 },
    }));

    return enabledAdvanced;
  },

  clearFocusRequest: () => set({ focusRequest: null }),
}));
