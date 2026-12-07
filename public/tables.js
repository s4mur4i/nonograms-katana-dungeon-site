// Auto-ported from nonograms-tools/tools/dungeon_tables.py
// Static lookup tables for Nonograms Katana dungeon items, objects, and bosses.

export const ITEM_NAMES = {
  "1": "Coin",
  "2": "Ruby",
  "3": "Mosaic",
  "4": "Hints",
  "5": "Experience",
  "10": "Katana",
  "11": "Shuriken",
  "12": "Fan",
  "13": "Petard",
  "14": "Bomb",
  "15": "Arrows",
  "16": "Makibishi",
  "17": "Boomerang",
  "18": "Ram",
  "19": "Mortar",
  "20": "Sushi",
  "30": "Wood",
  "31": "Stone",
  "32": "Steel",
  "33": "Charcoal",
  "34": "Gunpowder",
  "35": "Iron Sand",
  "36": "Chemicals",
  "37": "Treasure",
  "38": "Gold Ingot",
  "39": "Wooden Beam",
  "40": "Coffee Beans",
  "41": "Wooden Plank",
  "42": "Salmon",
  "43": "Tuna",
  "44": "Cup Of Coffee",
  "45": "Spices",
  "46": "Ramen",
  "47": "Curry",
  "48": "Anchor",
  "49": "Pearl",
  "50": "Treasure Map",
  "51": "Treasure Map",
  "52": "Treasure Map",
  "53": "Treasure Map Frag",
  "54": "Treasure Map Frag",
  "55": "Treasure Map Frag",
  "56": "Smuggler Map",
  "57": "Treasure Map Frag",
  "58": "Smuggler Map",
  "59": "Smuggler Map",
  "60": "Backpack",
  "61": "Axe",
  "62": "Pickaxe",
  "63": "Torch",
  "64": "Magnifier",
  "65": "Scarab",
  "66": "Maneki Neko",
  "67": "Pirate Compass",
  "68": "Oil Lamp",
  "69": "Porcelain Vase",
  "70": "Eye Of Horus",
  "71": "Hannya Mask",
  "72": "Templar Helm",
  "73": "Turquoise Skull",
  "74": "Dancing Shiva",
  "75": "Pirate Hat",
  "76": "Ship In Bottle",
  "77": "Black Pearl",
  "78": "Shogun Mortar",
  "79": "Shogun Katana",
  "80": "Hotei",
  "81": "Necklace",
  "82": "Codex",
  "83": "Banner",
  "84": "Supplies",
  "85": "Helmet",
  "86": "Dagger",
  "87": "Trigonometry",
  "88": "Emerald Tablet",
  "89": "Historical Library",
  "90": "Treasure Map",
  "91": "Safe",
  "92": "Astrolabe",
  "93": "Tetrachloroaurate",
  "94": "Telescope",
  "95": "Cinema Proj",
  "96": "Barometer",
  "97": "Hat Of Concentration",
  "98": "Flamethrower",
  "99": "Solver 1 Prototype",
  "100": "Dinar",
  "101": "Paper",
  "102": "Silk",
  "103": "Dates",
  "104": "Olive Oil",
  "105": "Honey",
  "106": "Kimono",
  "107": "Ninja Suit",
  "108": "Samurai Armor",
  "109": "Date Cake",
  "110": "Glass",
  "111": "Elixir Of Insight",
  "112": "Firework",
  "113": "Malu",
  "114": "Punched Card",
  "115": "Pot Of Gold",
  "116": "Titanium Parts",
  "117": "Grimoire",
  "118": "Madness Grenade",
  "119": "Hero Ring",
  "120": "Potion Of Healing",
  "121": "Potion Of Energy",
  "122": "Potion Of Healing",
  "123": "Potion Ambrosia",
  "124": "Potion Berserker Rage",
  "125": "Ancient Page",
  "126": "Drum Taiko",
  "127": "Ultraviolet Cherry",
  "128": "Meteoric Iron",
  "129": "Meteoric Steel",
  "133": "Mechanism",
  "134": "Blueprint",
  "135": "Wheat",
  "136": "Flour",
  "137": "Rice",
  "138": "Onigiri",
  "139": "Flatbread",
  "140": "Crypto Coin",
  "141": "Mushrooms",
  "142": "Emerald Tablet Shard",
  "143": "Kunai",
  "144": "Greek Grenade",
  "145": "Catacombs Map",
  "146": "Catacombs Map Frag",
  "147": "Old Scroll",
  "148": "Reagent",
  "149": "Catalyst",
  "150": "Smoothie",
  "151": "Poke",
  "152": "Cherry Bun",
  "153": "Mushroom Rice",
  "154": "Hero Sword",
  "155": "Hero Sword",
  "156": "Hero Sword",
  "157": "Hero Armor",
  "158": "Hero Armor",
  "159": "Hero Armor",
  "161": "Hero Shield",
  "162": "Hero Shield",
  "163": "Hero Ring",
  "164": "Hero Ring",
  "165": "Hero Ring",
  "166": "Mandrake Root",
  "167": "Key",
  "168": "Mech Spider",
  "169": "Baklava",
  "170": "Potion Of Mental Power",
  "171": "Potion Of Mental Power",
  "172": "Thread",
  "173": "Ariadne Thread",
  "174": "Throwing Net",
  "175": "Hero Ring",
  "176": "Hero Sword",
  "177": "Dragon Teeth",
  "178": "Egg",
  "179": "Soy Sauce",
  "180": "Mayonnaise",
  "181": "Teriyaki Salmon",
  "182": "Fried Eggs",
  "183": "Marinated Eggs",
  "184": "Potion Of Mental Power",
  "186": "Synthetic Fertilizer",
  "187": "Mandra Cola",
  "188": "Hero Shield",
  "189": "Ring Of Dark Lady",
  "190": "Throwing",
  "191": "Throwing",
  "192": "Mental Power",
  "193": "Golden Egg",
  "194": "Strawberry",
  "195": "Mercury",
  "196": "Porcini Mushroom",
  "197": "Titanium",
  "198": "Ginkgo",
  "199": "Herbs",
  "200": "Ship",
  "202": "Caravan",
  "203": "Firework",
  "204": "Airship",
  "205": "Throwing",
  "206": "Flamethrower",
  "207": "Train",
  "208": "Throwing",
  "209": "Grappling Hook",
  "210": "Cinnabar",
  "211": "Arsenopyrite",
  "212": "Smoothie",
  "213": "Jam",
  "214": "Salamander Hide",
  "215": "Salamander Velour",
  "216": "Hero Armor",
  "217": "Potion Of Mental Power",
  "218": "Balm",
  "219": "Bedroll",
  "220": "Muffin",
  "221": "Pasta",
  "222": "Key",
  "223": "Metal Detector",
  "224": "Empty Bottles",
  "225": "Familiar",
  "226": "Familiar",
  "227": "Familiar",
  "230": "Pet",
  "231": "Pet",
  "232": "Pet",
  "233": "Pet",
  "235": "Tofu",
  "236": "Inarizushi",
  "237": "Ariadne Thread",
  "238": "Ariadne Thread",
  "239": "Ariadne Thread",
  "241": "Quartz",
  "242": "Crystal R",
  "243": "Crystal G",
  "244": "Crystal B",
  "245": "Crystal V",
  "246": "Diamond",
  "247": "Bamboo",
  "248": "Shishi Odoshi",
  "249": "Enzyme",
  "250": "Milk",
  "251": "Cheese1",
  "252": "Cheese2",
  "253": "Hero Sword",
  "254": "Hero Armor",
  "255": "Hero Shield",
  "256": "Red Diamond",
  "257": "Goat",
  "258": "Ice Cream",
  "259": "Puzza",
  "260": "Red Diamond",
  "261": "Goat",
  "262": "Malu",
  "263": "Punched Card",
  "264": "Microchip",
  "265": "Floppy Disk",
  "266": "Experiments",
  "267": "Soybean",
  "268": "Koji",
  "269": "Natto",
  "270": "Yuba",
  "271": "Miso Paste",
  "272": "Miso Soup",
  "273": "Amazake",
  "274": "Senpai",
  "275": "Golden Katana",
  "276": "Golden Mortar",
  "277": "Golden Kunai",
  "280": "Bone",
  "281": "Bone Meal",
  "282": "Perfect Fertilizer",
  "283": "Chariot",
  "284": "Ankh",
  "285": "Ankh Grenade",
  "286": "Papyrus Plant",
  "287": "Papyrus Blank",
  "288": "Papyrus Egypt",
  "289": "Mummy Honey",
  "290": "Infrared Date",
  "291": "Pharaoh Dagger",
  "292": "Mummy Bandages",
  "293": "Ibis Mummy",
  "294": "Mummy Powder",
  "295": "Heart Scarab",
  "296": "Bronze Mirror",
  "297": "Wall Painting",
  "298": "Ushabti",
  "299": "Bastet",
  "300": "Bastet",
  "303": "Whip",
  "304": "Antidote",
  "305": "Secret Name",
  "306": "Secret Name",
  "307": "Crook And Flail",
  "308": "Crown Of Egypt",
  "309": "Nefersah Golden Mask",
  "310": "Book Of Dead Seth",
  "311": "Book Of Dead Complete",
  "312": "Crook And Flail",
  "313": "Crown Of Egypt",
  "314": "Pharaoh Golden Mask",
  "315": "Desert Impactite",
  "316": "Olives",
  "130": "Avocado",
  "131": "Steamobile",
  "132": "Gears",
  "160": "Hero Shield",
  "185": "Horn",
  "301": "Statuette of Anubis",
  "302": "Statuette of Anubis",
  "317": "Jetpack",
  "318": "Dungeon Map Kit",
  "319": "Dungeon Map"
};

export const RW_INFO = {
  "2": [
    "chest",
    ""
  ],
  "3": [
    "crate",
    ""
  ],
  "4": [
    "crate",
    ""
  ],
  "7": [
    "chest",
    "Drum Taiko"
  ],
  "12": [
    "debris",
    ""
  ],
  "13": [
    "debris",
    ""
  ],
  "15": [
    "loot",
    "Ancient Page"
  ],
  "20": [
    "debris",
    ""
  ],
  "21": [
    "chest",
    ""
  ],
  "25": [
    "loot",
    "Ultraviolet Cherry"
  ],
  "26": [
    "crate",
    ""
  ],
  "27": [
    "trap",
    ""
  ],
  "28": [
    "trap",
    ""
  ],
  "29": [
    "trap",
    ""
  ],
  "30": [
    "trap",
    ""
  ],
  "31": [
    "loot",
    "Mushrooms"
  ],
  "32": [
    "shrine",
    ""
  ],
  "33": [
    "trap",
    ""
  ],
  "34": [
    "chest",
    "Soy Sauce"
  ],
  "35": [
    "trap",
    ""
  ],
  "37": [
    "chest",
    "Treasure"
  ],
  "38": [
    "shrine",
    ""
  ],
  "39": [
    "shrine",
    ""
  ],
  "41": [
    "chest",
    "Mushrooms"
  ],
  "42": [
    "chest",
    "Porcini Mushroom"
  ],
  "43": [
    "chest",
    "Strawberry"
  ],
  "44": [
    "chest",
    "Herbs"
  ],
  "45": [
    "loot",
    "Ginkgo"
  ],
  "48": [
    "torch",
    "Torch / Brazier"
  ],
  "49": [
    "loot",
    "Meteoric Iron"
  ],
  "50": [
    "loot",
    "Cinnabar"
  ],
  "51": [
    "loot",
    "Arsenopyrite"
  ],
  "53": [
    "trap",
    ""
  ],
  "54": [
    "loot",
    "Honey"
  ],
  "55": [
    "loot",
    "Grimoire"
  ],
  "58": [
    "torch",
    "Campfire / Brazier"
  ],
  "59": [
    "portal",
    ""
  ],
  "60": [
    "trap",
    ""
  ],
  "61": [
    "chest",
    "Bamboo"
  ],
  "62": [
    "chest",
    "Empty Bottles"
  ],
  "63": [
    "loot",
    "Meteoric Iron"
  ],
  "64": [
    "loot",
    "Cinnabar"
  ],
  "65": [
    "loot",
    "Arsenopyrite"
  ],
  "66": [
    "chest",
    "Quartz"
  ],
  "67": [
    "chest",
    "Crystal R"
  ],
  "68": [
    "chest",
    "Crystal G"
  ],
  "69": [
    "chest",
    "Crystal B"
  ],
  "70": [
    "chest",
    "Crystal V"
  ],
  "73": [
    "trap",
    ""
  ],
  "74": [
    "shrine",
    ""
  ],
  "76": [
    "interact",
    ""
  ],
  "77": [
    "interact",
    ""
  ],
  "78": [
    "interact",
    ""
  ],
  "83": [
    "interact",
    ""
  ],
  "84": [
    "interact",
    ""
  ],
  "85": [
    "torch",
    "Torch / Brazier"
  ],
  "86": [
    "torch",
    "Torch / Brazier"
  ],
  "87": [
    "torch",
    "Torch / Brazier"
  ],
  "88": [
    "shrine",
    ""
  ],
  "94": [
    "loot",
    ""
  ],
  "95": [
    "shrine",
    ""
  ],
  "102": [
    "chest",
    "Chariot"
  ],
  "103": [
    "chest",
    ""
  ],
  "104": [
    "crate",
    ""
  ],
  "105": [
    "crate",
    ""
  ],
  "106": [
    "crate",
    ""
  ],
  "107": [
    "debris",
    ""
  ],
  "108": [
    "debris",
    ""
  ],
  "109": [
    "debris",
    ""
  ],
  "110": [
    "loot",
    "Papyrus Egypt"
  ],
  "121": [
    "debris",
    ""
  ],
  "122": [
    "chest",
    "Mummy Honey"
  ],
  "123": [
    "loot",
    "Infrared Date"
  ],
  "124": [
    "loot",
    "Papyrus Plant"
  ],
  "125": [
    "loot",
    "Olives"
  ],
  "126": [
    "trap",
    ""
  ],
  "127": [
    "interact",
    ""
  ]
};

export const BOSS_IDS = new Set([346, 347, 371, 378, 381, 384, 389, 391, 392, 393, 394, 395, 396, 417, 432, 620, 624, 625, 626, 642, 643]);
