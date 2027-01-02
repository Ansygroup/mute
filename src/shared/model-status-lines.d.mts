/** The words that mean the model on this computer is on its way. */
export declare const modelStatusWords: string[];

export declare function preparingLine(progress?: string): string;

export declare function startingLine(): string;

export declare function failedLine(message?: string | undefined): string;

export declare function cannotRunLine(): string;

/** The pattern the packaged walk uses to find that line on the page. */
export declare function modelStatusPattern(): RegExp;
