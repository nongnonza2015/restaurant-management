import { Suspense } from "react";
import { MenuSetOffer } from "@/app/menu-set/menu-set-offer";
import { RecipeList } from "./recipe-list";

export default function RecipesPage() {
  return <RecipeList offer={<Suspense fallback={null}><MenuSetOffer /></Suspense>} />;
}
