/**
 * DSH Plugin SDK - Core Type Definitions
 * Based on observed DSH plugin patterns.
 */

export interface DSHContext {
  tools: {
    register: (tool: ToolDefinition) => void;
  };
  slots: {
    register: (slot: SlotDefinition, component: any) => void;
    inject: (name: string, callback: () => void) => void;
  };
  connection: {
    fetch: {
      register: (route: any) => void;
    };
  };
  sessionQuery: any;
  sessionProjectionCache: any;
  locale?: any;
  logger?: {
    info?: (...args: any[]) => void;
    warn?: (...args: any[]) => void;
  };
  get?: (name: string) => any;
  effect: (callback: () => void | (() => void), label?: string) => void;
}

export interface ToolExecutionContext {
  signal?: AbortSignal;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: any;
  output?: {
    schema: any;
    render?: (args: any, value: any) => any;
  };
  isConcurrencySafe?: (args: any) => boolean;
  presentCall?: (args: any) => any;
  execute: (args: any, exec?: ToolExecutionContext) => Promise<any>;
}

export interface SlotDefinition {
  name: string;
  id?: string;
  key?: string;
  order?: number;
  label?: string | (() => string);
  locale?: string;
  inject?: () => Record<string, any>;
}

export type PluginApplyFunction = (ctx: DSHContext) => void;

export declare function createPlugin(apply: PluginApplyFunction): {
  apply: PluginApplyFunction;
};

export interface PluginManifest {
  id: string;
  name: string;
  config?: Record<string, any>;
}
