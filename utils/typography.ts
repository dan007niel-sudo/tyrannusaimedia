import type { FlyerTitleStyle,FlyerSpec } from '../types';
export type TitleFont = {family:string;weight:number;tracking:number;maxSize:number;lineHeight:number;label:string;character:string};
export const TITLE_FONT:Record<FlyerTitleStyle,TitleFont>={
 brand:{family:'Montserrat',weight:700,tracking:0.01,maxSize:0.17,lineHeight:0.96,label:'Montserrat Bold',character:'Markenschrift · kräftig'},
 highlight:{family:'Bebas Neue',weight:400,tracking:0.01,maxSize:0.2,lineHeight:0.95,label:'Bebas Neue',character:'Schmal · filmisch'},
 serif:{family:'Lora',weight:400,tracking:0.2,maxSize:0.105,lineHeight:1.15,label:'Lora',character:'Klassisch · ruhig'},
 modern:{family:'Creato Display',weight:500,tracking:0.01,maxSize:0.17,lineHeight:1.02,label:'Creato Medium',character:'Modern · Magazin'},
 minimal:{family:'Creato Display',weight:400,tracking:0.11,maxSize:0.16,lineHeight:1.14,label:'Creato Regular',character:'Luftig · minimal'},
 black:{family:'Montserrat',weight:900,tracking:-0.015,maxSize:0.22,lineHeight:0.92,label:'Montserrat Black',character:'Massiv · plakativ'},
 condensed:{family:'Anton',weight:400,tracking:0.0,maxSize:0.23,lineHeight:0.96,label:'Anton',character:'Eng · monumental'},
 editorial:{family:'Bodoni Moda',weight:400,tracking:0.01,maxSize:0.18,lineHeight:1.15,label:'Bodoni Moda',character:'Elegant · hoher Kontrast'},
 displaySerif:{family:'Bodoni Moda',weight:900,tracking:-0.01,maxSize:0.23,lineHeight:0.96,label:'Bodoni Moda Black',character:'Dramatisch · Editorial'},
};
export const TITLE_STYLES=Object.keys(TITLE_FONT) as FlyerTitleStyle[];
export const TITLE_COLORS={
 auto:{label:'Auto',hex:'',light:false},
 ink:{label:'Schwarz',hex:'#171717',light:false},
 paper:{label:'Weiß',hex:'#fbfaf7',light:true},
 green:{label:'Tiefgrün',hex:'#184b37',light:false},
 blue:{label:'Kobalt',hex:'#103bb9',light:false},
 red:{label:'Vermilion',hex:'#b92424',light:false},
 orange:{label:'Orange',hex:'#d6400a',light:false},
 gold:{label:'Gold',hex:'#e5c27e',light:true},
} as const;
export type TitleColor=keyof typeof TITLE_COLORS;
export const TITLE_COLOR_KEYS=Object.keys(TITLE_COLORS) as TitleColor[];
export const titleText=(spec:FlyerSpec)=>spec.titleCase==='original'?spec.title.trim():spec.title.trim().toLocaleUpperCase('de-DE');
export function titleFont(spec:FlyerSpec):TitleFont{
 const base=TITLE_FONT[spec.style]??TITLE_FONT.brand;
 return typeof spec.titleTracking==='number'?{...base,tracking:spec.titleTracking/100}:base;
}
