import { NodeStatus } from './types';

export const NODE_WIDTH = 264;
export const NODE_HEIGHT = 128;
export const HISTORY_LIMIT = 50;

export interface StatusStyle {
  color: string;
  dotColor: string;
  textColor: string;
  bgColor: string;
  borderColor: string;
  accentBar: string;
}

export const NODE_STATUS_CONFIG: { [key in NodeStatus]: StatusStyle } = {
  [NodeStatus.ToDo]: {
    color: 'text-slate-300',
    dotColor: '#8B95A7',
    textColor: '#C5CBD8',
    bgColor: 'rgba(148, 163, 184, 0.10)',
    borderColor: 'rgba(148, 163, 184, 0.22)',
    accentBar: '#64748B',
  },
  [NodeStatus.InProgress]: {
    color: 'text-amber-300',
    dotColor: '#F59E0B',
    textColor: '#FCD34D',
    bgColor: 'rgba(245, 158, 11, 0.11)',
    borderColor: 'rgba(245, 158, 11, 0.26)',
    accentBar: '#F59E0B',
  },
  [NodeStatus.Done]: {
    color: 'text-emerald-300',
    dotColor: '#10B981',
    textColor: '#6EE7B7',
    bgColor: 'rgba(16, 185, 129, 0.11)',
    borderColor: 'rgba(16, 185, 129, 0.26)',
    accentBar: '#10B981',
  },
  [NodeStatus.Blocked]: {
    color: 'text-rose-300',
    dotColor: '#F43F5E',
    textColor: '#FDA4AF',
    bgColor: 'rgba(244, 63, 94, 0.11)',
    borderColor: 'rgba(244, 63, 94, 0.26)',
    accentBar: '#F43F5E',
  },
};

export const NODE_STATUS_BORDER_COLORS: { [key: string]: string } = {
  [NodeStatus.ToDo]: '#64748B',
  [NodeStatus.InProgress]: '#F59E0B',
  [NodeStatus.Done]: '#10B981',
  [NodeStatus.Blocked]: '#F43F5E',
};

// Constants for zoom functionality
export const INITIAL_VIEWBOX_WIDTH = 2000;
export const INITIAL_VIEWBOX_HEIGHT = 1500;
export const MIN_SCALE = 0.1;
export const MAX_SCALE = 3.0;
export const ZOOM_SENSITIVITY = 0.001;
export const PAN_SENSITIVITY = 1;

// Constants for node resizing
export const MIN_NODE_WIDTH = 200;
export const MIN_NODE_HEIGHT = 104;
export const RESIZE_HANDLE_SIZE = 10;

// Grid snapping
export const GRID_SIZE = 20;

// Obsidian Studio color constants for SVG / JS access
export const COLORS = {
  darkBg: '#101116',
  darkSurface: '#0B0C0F',
  darkCard: '#161820',
  darkBorder: '#232734',
  darkTextPrimary: '#F3F4F6',
  darkTextSecondary: '#9CA3B2',
  darkAccent: '#3B82F6',
  darkAccentHover: '#60A5FA',
  canvas: '#0B0C0F',
  edgeDefault: '#475064',
  edgeArrow: '#5A647B',
  edgeSelected: '#3B82F6',
  dotGrid: '#222736',
  nodeBg: '#15171F',
  nodeBorder: '#262B38',
};
