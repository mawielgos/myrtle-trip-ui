// Real GHIN clipboard layouts, without golfer names or identification numbers.
const detailed = [
  ["87H","11/10/2026","68.9/127","-","16.1","Glenview Park Golf Club"],
  ["87H","11/06/2026","68.9/127","-","16.1","Glenview Park Golf Club"],
  ["* 81A","11/05/2026","69.4/124","-","10.6","Winnetka Golf Club"],
  ["91H","11/03/2026","68.9/127","-","19.7","Glenview Park Golf Club"],
  ["84H","10/30/2026","64.2/115","-","19.5","Glenview Park Golf Club"],
  ["* 83H","10/27/2026","69.9/129","-","11.5","Glenview Park Golf Club"],
  ["* 84H","10/23/2026","69.9/129","-","12.4","Glenview Park Golf Club"],
  ["* 86A","10/22/2026","70.7/130","-","13.3","Sunset Valley Golf Club"],
  ["92H","10/20/2026","69.9/129","-","19.4","Glenview Park Golf Club"],
  ["* 40Ni","10/19/2026","34.0/122","-","12.8","Willow Hill Golf Course"],
  ["87H","10/17/2026","68.9/127","-","16.1","Glenview Park Golf Club"],
  ["94H","10/16/2026","69.9/129","-","21.1","Glenview Park Golf Club"],
  ["96H","10/13/2026","69.9/129","-","22.9","Glenview Park Golf Club"],
  ["89H","10/09/2026","69.9/129","-","16.7","Glenview Park Golf Club"],
  ["* 83A","10/03/2026","69.8/136","-","11.0","Bridges of Poplar Creek Country Club"],
  ["89H","09/29/2026","69.9/129","-","16.7","Glenview Park Golf Club"],
  ["* 84H","09/22/2026","67.8/124","-","14.8","Glenview Park Golf Club"],
  ["90A","09/21/2026","69.8/133","-","17.2","Conway Farms Golf Club"],
  ["89H","09/17/2026","69.9/129","-","16.7","Glenview Park Golf Club"],
  ["* 81A","09/12/2026","69.8/136","-","9.3","Bridges of Poplar Creek Country Club"],
];
const peer = [
  "91A|11/2026|66.4/115|-|24.2",
  "95A|11/2026|69.8/121|-|23.5",
  "92A|11/2026|68.4/118|-|22.6",
  "92A|10/2026|69.4/125|-|20.4",
  "94A|10/2026|68.8/124|-|23.0",
  "* 91A|10/2026|70.9/126|-|18.0",
  "92A|10/2026|68.5/115|-|23.1",
  "91A|09/2026|70.0/121|-|19.6",
  "95A|09/2026|69.8/127|-|22.4",
  "* 89A|09/2026|70.5/134|-|15.6",
  "* 91A|09/2026|70.1/123|-|19.2",
  "96A|08/2026|71.1/126|-|22.3",
  "96A|08/2026|71.5/125|-|22.1",
  "* 87A|08/2026|67.8/117|-|18.5",
  "* 88A|08/2026|71.5/136|-|13.7",
  "* 92A|08/2026|70.0/138|-|18.0",
  "* 88A|08/2026|69.9/125|-|16.4",
  "94A|07/2026|68.0/116|-|25.3",
  "91A|07/2026|70.0/121|-|19.6",
  "* 91A|07/2026|70.5/134|-1|18.1",
].map(line => line.split("|"));

export const detailedGhinPaste = ["Score","Date","C.R./Slope","PCC   ","info","Differential","Course","Revision Scores", ...detailed.flat()].join("\n");
export const lookupGhinPaste = ["Score","Date","C.R./Slope","PCC\u00a0\u00a0\u00a0*info*","Differential","#### Revision Scores",
  ...peer.flatMap(([score,date,rating,pcc,diff]) => [
    "**" + score.replace("*", "\\*") + "**", date, rating, pcc === "-" ? "\\-" : pcc, diff,
  ])].join("\n\n");
export const lookupGhinTabPaste = ["Score\tDate\tC.R./Slope\tPCC info\tDifferential","Revision Scores", ...peer.map(r => r.join("\t"))].join("\r\n");
