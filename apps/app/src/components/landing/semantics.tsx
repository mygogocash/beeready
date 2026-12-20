import { Link, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { Image, Pressable, Text, View, type ImageStyle, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';

/**
 * Native fallback for semantic landing-page primitives.
 * On web, Metro resolves `semantics.web.tsx` which emits true HTML5 landmarks and headings
 * (`<header>`, `<nav>`, `<main>`, `<section>`, `<article>`, `<h1>`..`<h3>`, `<footer>`, `<a>`, `<img>`).
 */

type BoxProps = {
  id?: string;
  className?: string;
  style?: StyleProp<ViewStyle>;
  ariaLabel?: string;
  children?: ReactNode;
};

type HeadingProps = {
  id?: string;
  className?: string;
  style?: StyleProp<TextStyle>;
  children?: ReactNode;
};

type AnchorProps = {
  href: string;
  className?: string;
  style?: StyleProp<ViewStyle>;
  ariaLabel?: string;
  external?: boolean;
  children?: ReactNode;
};

type ImgProps = {
  src: string;
  alt: string;
  width: number;
  height: number;
  className?: string;
  style?: StyleProp<ImageStyle>;
  priority?: boolean;
};

export function SemanticHeader({ id, style, ariaLabel, children }: BoxProps) {
  return (
    <View nativeID={id} accessibilityLabel={ariaLabel} style={style}>
      {children}
    </View>
  );
}

export function SemanticNav({ id, style, ariaLabel, children }: BoxProps) {
  return (
    <View nativeID={id} accessibilityLabel={ariaLabel} style={style}>
      {children}
    </View>
  );
}

export function SemanticMain({ id, style, children }: BoxProps) {
  return (
    <View nativeID={id} style={style}>
      {children}
    </View>
  );
}

export function SemanticSection({ id, style, ariaLabel, children }: BoxProps) {
  return (
    <View nativeID={id} accessibilityLabel={ariaLabel} style={style}>
      {children}
    </View>
  );
}

export function SemanticArticle({ id, style, children }: BoxProps) {
  return (
    <View nativeID={id} style={style}>
      {children}
    </View>
  );
}

export function SemanticFooter({ id, style, ariaLabel, children }: BoxProps) {
  return (
    <View nativeID={id} accessibilityLabel={ariaLabel} style={style}>
      {children}
    </View>
  );
}

export function H1({ id, style, children }: HeadingProps) {
  return (
    <Text nativeID={id} accessibilityRole="header" style={style}>
      {children}
    </Text>
  );
}

export function H2({ id, style, children }: HeadingProps) {
  return (
    <Text nativeID={id} accessibilityRole="header" style={style}>
      {children}
    </Text>
  );
}

export function H3({ id, style, children }: HeadingProps) {
  return (
    <Text nativeID={id} accessibilityRole="header" style={style}>
      {children}
    </Text>
  );
}

export function P({ id, style, children }: HeadingProps) {
  return (
    <Text nativeID={id} style={style}>
      {children}
    </Text>
  );
}

export function SemanticLink({ href, style, ariaLabel, children }: AnchorProps) {
  return (
    <Link href={href as Href} asChild>
      <Pressable accessibilityRole="link" accessibilityLabel={ariaLabel} style={style}>
        {typeof children === 'string' ? <Text>{children}</Text> : children}
      </Pressable>
    </Link>
  );
}

export function SemanticImg({ src, alt, width, height, style }: ImgProps) {
  return (
    <Image
      source={{ uri: src }}
      accessibilityLabel={alt || undefined}
      accessibilityElementsHidden={!alt}
      resizeMode="contain"
      style={[{ width, height }, style]}
    />
  );
}

export function JsonLdScript(_props: { data: unknown }) {
  return null;
}

export function LandingStyleSheet(_props: { css: string }) {
  return null;
}
