import { StyleSheet } from 'react-native';

// ============================================================
// Design System — InduBindu Modern Light Theme
// Elegant, brand-aligned UI
// ============================================================

export const Colors = {
  // Background hierarchy
  bg0: '#F7E6E6',      // brand background
  bg1: '#FFF6F6',      // card background
  bg2: '#F2D8DC',      // elevated card
  bg3: '#EFD1D6',      // input / chip background

  // Surface / borders
  border: '#D7A9B0',
  borderLight: '#EAC8CD',

  // Brand
  brand: '#8C2131',
  brandDim: '#8C213118',
  brandBorder: '#8C213144',

  // Status colours — elegant variants
  success: '#2E7D32',
  successDim: '#2E7D3215',
  warning: '#E65100',
  warningDim: '#E6510015',
  danger: '#C62828',
  dangerDim: '#C6282815',
  info: '#1565C0',
  infoDim: '#1565C015',

  // Stage colours
  stages: {
    readyForCutting:   { bg: '#E3F2FD', text: '#1565C0', border: '#1565C030' },
    inCutting:         { bg: '#BBDEFB', text: '#0D47A1', border: '#0D47A130' },
    readyForStitching: { bg: '#F3E5F5', text: '#6A1B9A', border: '#6A1B9A30' },
    inStitching:       { bg: '#E1BEE7', text: '#4A148C', border: '#4A148C30' },
    readyForRework:    { bg: '#FFEBEE', text: '#B71C1C', border: '#B71C1C33' },
    inRework:          { bg: '#FFCDD2', text: '#8E0000', border: '#8E000033' },
    readyForHandwork:  { bg: '#FFF3E0', text: '#AD1457', border: '#AD145730' },
    inHandwork:        { bg: '#F8BBD0', text: '#880E4F', border: '#880E4F30' },
    readyForQc:        { bg: '#E8F5E9', text: '#2E7D32', border: '#2E7D3230' },
    rework:            { bg: '#FFEBEE', text: '#C62828', border: '#C6282830' },
    readyForPackaging: { bg: '#FFF8E1', text: '#E65100', border: '#E6510030' },
    readyForShipping:  { bg: '#E0F2F1', text: '#1B5E20', border: '#1B5E2030' },
    default:           { bg: '#F5F5F5', text: '#424242', border: '#E0E0E0' },
  },

  // Priority colours
  priority: {
    urgent: '#C62828',
    high:   '#E65100',
    medium: '#1565C0',
    low:    '#757575',
  },

  // Text
  textPrimary:   '#3A151D',
  textSecondary: '#6E3C45',
  textMuted:     '#8D626A',
  textDisabled:  '#B69298',

  // White / Black
  white: '#FFFFFF',
  black: '#000000',
};

export const Spacing = {
  xs:  4,
  sm:  8,
  md:  14,
  lg:  20,
  xl:  28,
  xxl: 40,
};

export const Radius = {
  sm:  8,
  md:  12,
  lg:  16,
  xl:  22,
  full: 999,
};

export const Typography = {
  xs:   { fontSize: 11, lineHeight: 16 },
  sm:   { fontSize: 13, lineHeight: 18 },
  base: { fontSize: 15, lineHeight: 22 },
  lg:   { fontSize: 17, lineHeight: 24 },
  xl:   { fontSize: 20, lineHeight: 28 },
  xxl:  { fontSize: 24, lineHeight: 32 },
  h1:   { fontSize: 30, lineHeight: 38 },
};

// Stage display names
export const STAGE_LABELS: Record<string, string> = {
  pendingConfirmation: 'Pending Confirmation',
  confirmed:           'Confirmed',
  inventoryCheck:      'Inventory Check',
  readyForCutting:     'Ready for Cutting',
  inCutting:           'In Cutting',
  readyForStitching:   'Ready for Stitching',
  inStitching:         'In Stitching',
  readyForRework:      'Ready for Rework',
  inRework:            'In Rework',
  readyForHandwork:    'Ready for Handwork',
  inHandwork:          'In Handwork',
  readyForQc:          'Ready for QC',
  rework:              'Rework',
  readyForPackaging:   'Ready for Packaging',
  inPackaging:         'In Packaging',
  readyForShipping:    'Ready for Shipping',
  shipped:             'Shipped',
  delivered:           'Delivered',
  cancelled:           'Cancelled',
};

export const ROLE_LABELS: Record<string, string> = {
  admin:                 'Administrator',
  manager:               'Manager',
  manufacturing_manager: 'Manufacturing Manager',
  customer_support:      'Customer Support',
  cutting:               'Cutting Master',
  tailor:                'Tailor',
  handwork:              'Handwork',
  qc:                    'Quality Control',
  packing:               'Packing',
};

// Global shared styles
export const shared = StyleSheet.create({
  screen:     { flex: 1, backgroundColor: Colors.bg0 },
  centered:   { flex: 1, justifyContent: 'center', alignItems: 'center' },
  card:       { backgroundColor: Colors.bg1, borderRadius: Radius.lg, borderWidth: 1, borderColor: Colors.border, padding: Spacing.lg },
  divider:    { height: 1, backgroundColor: Colors.border },
  row:        { flexDirection: 'row', alignItems: 'center' },
  spacer:     { flex: 1 },
});
