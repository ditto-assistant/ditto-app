declare module "prismjs" {
  const Prism: {
    languages: Record<string, any>
    highlight(code: string, grammar: any, language: string): string
  }
  export const languages: Record<string, any>
  export function highlight(
    code: string,
    grammar: any,
    language: string
  ): string
  export default Prism
}

declare module "prismjs/components/*"
