declare module "prismjs" {
  export const languages: Record<string, any>
  export function highlight(
    code: string,
    grammar: any,
    language: string
  ): string
}
