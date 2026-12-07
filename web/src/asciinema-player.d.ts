declare module 'asciinema-player' {
  export interface PlayerInstance {
    dispose: () => void;
    play: () => void;
    pause: () => void;
    seek: (position: number) => void;
    getCurrentTime: () => number;
    getDuration: () => number;
  }

  export interface PlayerOptions {
    autoPlay?: boolean;
    loop?: boolean;
    speed?: number;
    idleTimeLimit?: number;
    theme?: string;
    fit?: 'width' | 'height' | 'both' | false;
    controls?: boolean | 'auto';
    poster?: string;
    terminalFontSize?: string;
    terminalFontFamily?: string;
    terminalLineHeight?: number;
  }

  export function create(
    src: string | { data: string } | Record<string, unknown>,
    container: HTMLElement,
    opts?: PlayerOptions
  ): PlayerInstance;
}

declare module 'asciinema-player/dist/bundle/asciinema-player.css';
