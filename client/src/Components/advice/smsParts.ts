/**
 * How many SMS parts a text takes, as operators count them (and Ortho Core charges them, decisions/0008): Persian
 * text goes as UCS-2, 70 characters in one part or 67 per part when split; plain Latin text 160, or 153 per part.
 * Only a hint for the doctor before sending advice by SMS (decisions/0289); Core's own count is what is charged.
 */
export function smsParts(text: string): number {
    if (!text) return 0;
    const latin = /^[\x20-\x7e\n\r]*$/.test(text);
    const single = latin ? 160 : 70;
    const multi = latin ? 153 : 67;
    const length = [...text].length;
    return length <= single ? 1 : Math.ceil(length / multi);
}
