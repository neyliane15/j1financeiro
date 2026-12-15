import type { Category } from './types'

export interface CategoryGroup {
  category: Category
  children: Category[]
}

const byOrder = (a: Category, b: Category) =>
  (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name, 'pt-BR')

/**
 * Plano de contas em 2 níveis: categorias (sem parent_id) com suas subcategorias.
 * Subcategoria cujo pai não veio na lista (ex.: filtrada por tipo) vira categoria solta.
 */
export function buildCategoryTree(categories: Category[]) {
  const byId = new Map(categories.map((c) => [c.id, c]))
  const children = new Map<string, Category[]>()
  const roots: Category[] = []
  for (const c of categories) {
    if (c.parent_id && byId.has(c.parent_id)) {
      const list = children.get(c.parent_id) ?? []
      list.push(c)
      children.set(c.parent_id, list)
    } else roots.push(c)
  }
  const groups: CategoryGroup[] = roots
    .sort(byOrder)
    .map((category) => ({ category, children: (children.get(category.id) ?? []).sort(byOrder) }))
  /** categoria principal de um id (ela mesma se já for principal) */
  const rootOf = (id: string | null | undefined): Category | undefined => {
    const c = id ? byId.get(id) : undefined
    if (!c) return undefined
    return c.parent_id ? (byId.get(c.parent_id) ?? c) : c
  }
  return { groups, byId, rootOf }
}

/** "Operacionais › Manutenção" (ou só o nome da categoria). */
export function categoryPath(tree: ReturnType<typeof buildCategoryTree>, id: string | null | undefined): string {
  const c = id ? tree.byId.get(id) : undefined
  if (!c) return ''
  const root = tree.rootOf(id)
  return root && root.id !== c.id ? `${root.name} › ${c.name}` : c.name
}
