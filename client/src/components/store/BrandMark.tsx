import { cn } from "@/lib/utils";

/** Logo oficial emoldurado pelo degradê da marca (branco → bege → dourado).
 *  A imagem é usada sem filtro nem blend: as cores do arquivo ficam intactas;
 *  o passe-partout usa o mesmo branco do JPG para o fundo desaparecer. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "w-full bg-[linear-gradient(135deg,#ffffff_0%,hsl(36_25%_92%)_45%,hsl(43_62%_47%)_100%)] p-[3px] shadow-[0_1px_0_hsl(36_18%_86%)]",
        className,
      )}
    >
      <div className="bg-[#f6f6f8] p-2 sm:p-4">
        <img
          src="/products/logo-nova.jpg"
          alt="CF Closet"
          className="block w-full object-contain"
        />
      </div>
    </div>
  );
}
