import type { ReactNode } from "react";
import { useState } from "react";
import { Check, ChevronDown } from "lucide-react";

import { cn } from "@acme/ui";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@acme/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@acme/ui/popover";

import { ItemIcon } from "~/component/item-icon";

const COIN_ITEM_ID = 500;
const AUTO_VALUE = "auto";

export interface RecipeOptionIngredient {
  item: { id: number; name: string; icon: string | null };
  amount: number;
  /** Cost of one unit of this ingredient under the current buy/craft choices. */
  unitCost: number;
}

export interface RecipeOption {
  craftId: number;
  name: string;
  proficiency: string | null;
  /** Labor for one run of the recipe, after proficiency discounts. */
  labor: number;
  /** Units of the material that one run makes. */
  produced: number;
  /** Cost of one unit of the material when made with this recipe. */
  unitCost: number;
  ingredients: RecipeOptionIngredient[];
}

function formatGold(value: number): string {
  return `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}g`;
}

function formatCount(value: number): string {
  return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

/** The ingredient that makes up most of a recipe's cost, which tells same-named recipes apart. */
function getMainIngredient(option: RecipeOption): string | null {
  let best: RecipeOptionIngredient | null = null;
  for (const ingredient of option.ingredients) {
    if (ingredient.item.id === COIN_ITEM_ID) continue;
    if (
      !best ||
      ingredient.unitCost * ingredient.amount > best.unitCost * best.amount
    ) {
      best = ingredient;
    }
  }
  return best?.item.name ?? null;
}

/**
 * A short name for a recipe. Recipe names often repeat the item ("Fabric: Fast Processing"), so the
 * item part is dropped; a recipe named only after the item is named by its main ingredient instead.
 */
export function getRecipeLabel(option: RecipeOption, itemName: string): string {
  const name = option.name.trim();
  const prefix = `${itemName.trim()}:`.toLowerCase();
  const rest = name.toLowerCase().startsWith(prefix)
    ? name.slice(prefix.length).trim()
    : name.toLowerCase() === itemName.trim().toLowerCase()
      ? ""
      : name;
  if (rest) return rest;
  const main = getMainIngredient(option);
  return main ? `From ${main}` : name;
}

function summarizeIngredients(option: RecipeOption): string {
  const names = option.ingredients
    .filter(({ item }) => item.id !== COIN_ITEM_ID)
    .map(({ item }) => item.name);
  return names.length > 3
    ? `${names.slice(0, 3).join(", ")} +${names.length - 3}`
    : names.join(", ");
}

function optionValue(craftId: number) {
  return `recipe-${craftId}`;
}

/**
 * A chip beside a crafted material with more than one recipe. It opens a searchable list of the
 * recipes; the highlighted one (by hover or arrow keys) is previewed with its full ingredient list.
 */
export function MaterialRecipePicker({
  itemName,
  options,
  activeCraftId,
  manual,
  onSelect,
}: {
  itemName: string;
  /** Every recipe of the material, cheapest first. */
  options: RecipeOption[];
  /** The recipe the tree uses now. */
  activeCraftId: number;
  /** Whether the recipe was picked by hand (otherwise Auto picks the cheapest). */
  manual: boolean;
  /** Pass null to go back to Auto. */
  onSelect: (craftId: number | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(optionValue(activeCraftId));
  const activeIndex = options.findIndex(
    (option) => option.craftId === activeCraftId,
  );
  const active = options[activeIndex];
  const cheapest = options[0];
  const previewed =
    highlighted === AUTO_VALUE
      ? cheapest
      : options.find((option) => optionValue(option.craftId) === highlighted);
  const position = `${activeIndex + 1} of ${options.length}`;
  const chipLabel = manual
    ? `${active ? getRecipeLabel(active, itemName) : "Recipe"} · ${position}`
    : `Auto · ${position}`;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setHighlighted(manual ? optionValue(activeCraftId) : AUTO_VALUE);
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Recipe for ${itemName}: ${chipLabel}`}
          className={cn(
            "inline-flex h-5 max-w-[180px] shrink-0 items-center gap-1 rounded-[5px] border px-1.5 text-[11px] transition-colors duration-75",
            manual
              ? "border-primary/50 bg-primary/10 text-primary hover:bg-primary/15"
              : "bg-muted/60 text-muted-foreground hover:text-foreground hover:border-ring/40",
            "data-[state=open]:border-ring/60 data-[state=open]:text-foreground",
          )}
        >
          {manual ? (
            <span className="bg-primary size-1.5 shrink-0 rounded-full" />
          ) : null}
          <span className="truncate">{chipLabel}</span>
          <ChevronDown className="size-3 shrink-0 opacity-70" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="flex w-auto items-start overflow-hidden p-0">
        <Command
          value={highlighted}
          onValueChange={setHighlighted}
          className="w-[360px]"
          loop
        >
          <CommandInput
            placeholder={`Search ${itemName} recipes or ingredients…`}
            className="h-9 text-[12.5px]"
          />
          <CommandList className="max-h-[min(360px,50vh)]">
            <CommandEmpty>No recipe matches.</CommandEmpty>
            <CommandItem
              value={AUTO_VALUE}
              keywords={["auto", "cheapest"]}
              onSelect={() => {
                onSelect(null);
                setOpen(false);
              }}
              className="h-auto items-start py-1.5"
            >
              <span className="flex size-3.5 shrink-0 pt-0.5">
                {!manual ? <Check className="size-3.5" /> : null}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">
                  Auto: use the cheapest
                </span>
                <span className="text-muted-foreground block text-[11px]">
                  Follows prices as they change
                </span>
              </span>
            </CommandItem>
            <CommandSeparator />
            {options.map((option, index) => {
              const isActive = manual && option.craftId === activeCraftId;
              const extra = option.unitCost - (cheapest?.unitCost ?? 0);
              return (
                <CommandItem
                  key={option.craftId}
                  value={optionValue(option.craftId)}
                  keywords={[
                    option.name,
                    ...option.ingredients.map(({ item }) => item.name),
                  ]}
                  onSelect={() => {
                    onSelect(option.craftId);
                    setOpen(false);
                  }}
                  className="h-auto items-start py-1.5"
                >
                  <span className="flex size-3.5 shrink-0 pt-0.5">
                    {isActive ? <Check className="size-3.5" /> : null}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate font-medium">
                        {getRecipeLabel(option, itemName)}
                      </span>
                      {index === 0 ? (
                        <span className="shrink-0 rounded border border-green-500/30 bg-green-500/10 px-1 text-[10.5px] text-green-600 dark:text-green-400">
                          Cheapest
                        </span>
                      ) : null}
                    </span>
                    <span className="text-muted-foreground block truncate text-[11px]">
                      {[
                        option.produced > 1
                          ? `Makes ${formatCount(option.produced)}`
                          : null,
                        option.labor > 0
                          ? `${formatCount(option.labor)} labor`
                          : null,
                        summarizeIngredients(option),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  <span className="shrink-0 pt-px text-right tabular-nums">
                    <span className="font-medium">
                      {formatGold(option.unitCost)}
                    </span>
                    {index > 0 && extra >= 0.005 ? (
                      <span className="block text-[10.5px] text-red-500">
                        +{formatGold(extra)}
                      </span>
                    ) : null}
                  </span>
                </CommandItem>
              );
            })}
          </CommandList>
          <div className="text-muted-foreground flex items-center gap-1.5 border-t px-3 py-1.5 text-[10.5px]">
            <Key>↑↓</Key> move <Key>↵</Key> choose <Key>Esc</Key> close
          </div>
        </Command>
        {previewed ? (
          <RecipePreview
            option={previewed}
            isAuto={highlighted === AUTO_VALUE}
            activeUnitCost={active?.unitCost ?? null}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

function Key({ children }: { children: ReactNode }) {
  return (
    <kbd className="bg-muted rounded border px-1 font-sans text-[10px]">
      {children}
    </kbd>
  );
}

function RecipePreview({
  option,
  isAuto,
  activeUnitCost,
}: {
  option: RecipeOption;
  isAuto: boolean;
  activeUnitCost: number | null;
}) {
  const diff = activeUnitCost == null ? 0 : option.unitCost - activeUnitCost;
  const ingredients = option.ingredients.filter(
    ({ item, unitCost, amount }) =>
      item.id !== COIN_ITEM_ID || unitCost * amount >= 0.005,
  );

  return (
    <div
      className="bg-muted/30 hidden w-[290px] self-stretch border-l text-[12px] sm:flex sm:flex-col"
      aria-live="polite"
    >
      <div className="border-b px-3 py-2.5">
        <p className="text-muted-foreground text-[10.5px] font-medium">
          {isAuto ? "Auto uses" : "Recipe"}
        </p>
        <p className="truncate font-semibold">{option.name}</p>
        <p className="text-muted-foreground text-[11px]">
          {[
            `Makes ${formatCount(option.produced)}`,
            option.proficiency,
            option.labor > 0 ? `${formatCount(option.labor)} labor` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <div className="flex-1 px-1.5 py-1">
        <div className="text-muted-foreground grid h-6 grid-cols-[1fr_36px_64px] items-center gap-2 px-1.5 text-[10.5px] font-medium">
          <span>Ingredient</span>
          <span className="text-right">Qty</span>
          <span className="text-right">Total</span>
        </div>
        {ingredients.map(({ item, amount, unitCost }) => (
          <div
            key={item.id}
            className="grid h-7 grid-cols-[1fr_36px_64px] items-center gap-2 px-1.5"
            title={`${formatGold(unitCost)} each`}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="[&>*]:size-4">
                <ItemIcon icon={item.icon} name={item.name} size="sm" />
              </span>
              <span className="truncate">
                {item.id === COIN_ITEM_ID ? "Gold fee" : item.name}
              </span>
            </span>
            <span className="text-muted-foreground text-right tabular-nums">
              {item.id === COIN_ITEM_ID ? null : `×${formatCount(amount)}`}
            </span>
            <span className="text-right tabular-nums">
              {formatGold(unitCost * amount)}
            </span>
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between border-t px-3 py-2">
        <span className="text-muted-foreground">
          Per unit
          {option.produced > 1 ? ` (÷${formatCount(option.produced)})` : ""}
        </span>
        <span className="tabular-nums">
          <span className="font-semibold">{formatGold(option.unitCost)}</span>
          {Math.abs(diff) >= 0.005 ? (
            <span
              className={cn(
                "ml-1.5 text-[11px]",
                diff > 0
                  ? "text-red-500"
                  : "text-green-600 dark:text-green-400",
              )}
            >
              {diff > 0 ? "+" : "−"}
              {formatGold(Math.abs(diff))} vs current
            </span>
          ) : null}
        </span>
      </div>
    </div>
  );
}
